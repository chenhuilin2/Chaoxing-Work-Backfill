import type { BlankSlot, EssaySlot } from '../domain/types';
import { normalizeInlineWhitespace } from '../utils/text';
import { isHidden, queryAll } from '../utils/dom';
import { getUEditor } from '../infrastructure/env';

const BLANK_HOLDER_SELECTOR = '.Answer, .sub_que_div, .mark_fill, .tiankong, [dataId], [dataid]';

/** 从 id / name / dataId 里取学习通的空位编号（如 answerEditor8887247431 → 8887247431） */
export function readDataId(element: Element): string {
  const raw = [
    element.getAttribute('dataId'),
    element.getAttribute('dataid'),
    element.getAttribute('id'),
    element.getAttribute('name'),
  ]
    .filter(Boolean)
    .join(' ');
  return raw.match(/\d{4,}/u)?.[0] ?? '';
}

/** 富文本内容转纯文本（UEditor 的 getContent 返回 HTML） */
export function htmlToText(html: string): string {
  return normalizeInlineWhitespace(
    html
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/p>/giu, '\n')
      .replace(/<[^>]+>/gu, '')
      .replace(/&nbsp;/giu, ' ')
      .replace(/&lt;/giu, '<')
      .replace(/&gt;/giu, '>')
      .replace(/&quot;/giu, '"')
      .replace(/&#39;|&apos;/giu, "'")
      .replace(/&amp;/giu, '&'),
  );
}

/** 读某个作答控件的当前值（用于「跳过已答」与回填校验） */
export function readControlValue(
  control: HTMLInputElement | HTMLTextAreaElement | HTMLElement | null,
): string {
  if (!control) return '';
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    return normalizeInlineWhitespace(control.value ?? '');
  }
  return normalizeInlineWhitespace((control as HTMLElement).innerText ?? control.textContent ?? '');
}

function readEditorContent(editorId: string): string {
  if (!editorId) return '';
  const editor = getUEditor(editorId);
  if (!editor?.getContent) return '';
  try {
    return htmlToText(editor.getContent() ?? '');
  } catch {
    return '';
  }
}

/**
 * 读取填空题的每个空位。
 *
 * 三条路径覆盖已知版本：
 * A. 考试页：每个空一个 UEditor（`textarea#answerEditor<dataId>` + `[dataId]` 容器）
 * B. 作业页：若干 `<input type="text">`，顺序即空序
 * C. 兜底：块内 contenteditable
 *
 * 每个空都带着 `holder`，回填后靠它在**本空范围内**找「保存」按钮——试卷页的保存
 * 是按空提交的（saveQuestion(qid, dataId)），整题一起点会漏存。
 */
export function readBlankSlots(container: Element): BlankSlot[] {
  const slots: BlankSlot[] = [];

  const editorTextareas = queryAll<HTMLTextAreaElement>(
    container,
    'textarea[name^="answerEditor"], textarea[id^="answerEditor"], textarea[name^="answerEditor"]',
  );
  editorTextareas.forEach((textarea, index) => {
    const editorId = textarea.id || textarea.name;
    const holder = (textarea.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? textarea.parentElement;
    slots.push({
      index: index + 1,
      holder,
      input: textarea,
      editable: null,
      editorId,
      dataId: readDataId(textarea),
    });
  });
  if (slots.length > 0) return slots;

  const inputs = queryAll<HTMLInputElement>(container, 'input[type="text"], input.tk, .mark_fill input')
    .filter((input) => !isHidden(input) && !input.disabled && input.type !== 'hidden');
  inputs.forEach((input, index) => {
    const holder = (input.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? input.parentElement;
    slots.push({
      index: index + 1,
      holder,
      input,
      editable: null,
      editorId: '',
      dataId: readDataId(input),
    });
  });
  if (slots.length > 0) return slots;

  const editables = queryAll<HTMLElement>(container, '[contenteditable="true"]').filter(
    (element) => !isHidden(element),
  );
  editables.forEach((editable, index) => {
    slots.push({
      index: index + 1,
      holder: (editable.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? editable.parentElement,
      input: null,
      editable,
      editorId: '',
      dataId: readDataId(editable),
    });
  });
  return slots;
}

/** 读取简答题的编辑器（UEditor 优先，其次 textarea / contenteditable） */
export function readEssaySlot(container: Element): EssaySlot | null {
  const textarea = queryAll<HTMLTextAreaElement>(
    container,
    'textarea[name^="answerEditor"], textarea[id^="answerEditor"], textarea',
  ).find((element) => !isHidden(element));
  if (textarea) {
    return {
      holder: (textarea.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? textarea.parentElement,
      textarea,
      editable: null,
      editorId: textarea.id || textarea.name,
      dataId: readDataId(textarea),
    };
  }

  const editable = queryAll<HTMLElement>(container, '[contenteditable="true"]').find(
    (element) => !isHidden(element),
  );
  if (editable) {
    return {
      holder: (editable.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? editable.parentElement,
      textarea: null,
      editable,
      editorId: '',
      dataId: readDataId(editable),
    };
  }
  return null;
}

export function readBlankAnswers(slots: readonly BlankSlot[]): string {
  return slots
    .map((slot) => {
      const fromEditor = readEditorContent(slot.editorId);
      if (fromEditor) return fromEditor;
      return readControlValue(slot.input ?? slot.editable);
    })
    .filter(Boolean)
    .join('｜');
}

export function readEssayAnswer(slot: EssaySlot | null): string {
  if (!slot) return '';
  const fromEditor = readEditorContent(slot.editorId);
  if (fromEditor) return fromEditor;
  return readControlValue(slot.textarea ?? slot.editable);
}

/** UEditor 实例已挂到 textarea 上时，直接写入编辑器；否则走原生 textarea 赋值 */
export function writeEditorContent(editorId: string, text: string): boolean {
  const editor = getUEditor(editorId);
  if (!editor?.setContent) return false;
  const html = text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/\n/gu, '<br>');
  try {
    editor.setContent(html);
    editor.fireEvent?.('contentChange');
    return true;
  } catch {
    return false;
  }
}
