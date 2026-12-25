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
  // 跨 iframe 的节点 instanceof 会失败：按能力判断（input / textarea 才有 string value）
  const value = (control as { value?: unknown }).value;
  if (typeof value === 'string') return normalizeInlineWhitespace(value);
  return normalizeInlineWhitespace((control as HTMLElement).innerText ?? control.textContent ?? '');
}

function textToEditorHtml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/\n/gu, '<br>');
}

/**
 * 编辑器 iframe 里真正可编辑的 body（`<body class="view" contenteditable="true">`）。
 *
 * UEditor 的实际输入区在 iframe 文档里，同源 about:blank，可直接写 DOM。实验题这类
 * 作业页只有它才拿得到内容——`UE.getEditor` 不一定能从脚本沙箱里摸到，所以优先走这里。
 * 跨域 iframe 取 contentDocument 会抛异常，按「没有」处理。
 */
export function iframeEditableBody(host: Element | null | undefined): HTMLElement | null {
  if (!host) return null;
  const container = editorContainer(host);
  if (!container) return null;
  const frame = container.matches('iframe')
    ? container
    : (container.querySelector('iframe') as HTMLIFrameElement | null);
  if (!frame) return null;
  try {
    const body = (frame as HTMLIFrameElement).contentDocument?.body ?? null;
    if (!body) return null;
    const editable = body.isContentEditable || body.getAttribute('contenteditable') === 'true';
    return editable ? body : null;
  } catch {
    return null;
  }
}

function readEditorContent(editorId: string, host?: Element | null): string {
  const body = iframeEditableBody(host);
  if (body) return htmlToText(body.innerHTML ?? '');
  if (!editorId) return '';
  const editor = getUEditor(editorId, host);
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
  const textareas = queryAll<HTMLTextAreaElement>(
    container,
    'textarea[name^="answerEditor"], textarea[id^="answerEditor"], textarea',
  );
  const textarea = textareas.find((element) => !isHidden(element));
  if (textarea) {
    return {
      holder: (textarea.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? textarea.parentElement,
      textarea,
      editable: null,
      editorId: textarea.id || textarea.name,
      dataId: readDataId(textarea),
    };
  }

  // 实验题 / 简答题（作业页）：真正的编辑器是 UEditor 的 iframe（body 是 contenteditable），
  // 原型 textarea#answer<qid> 被设成 display:none 只用来提交同步。它本身不是可写控件，
  // 必须背后真有编辑器才算可填，否则会写出「写进了隐藏域、页面没变」的假成功。
  // 先看 iframe 能不能直接写；拿不到再退回 UE 实例（某些页面 iframe 跨域/尚未建好）。
  const editorBacked = textareas.find((element) => {
    const id = element.id || element.name;
    if (id === '' || editorContainer(element) === null) return false;
    return iframeEditableBody(element) !== null || getUEditor(id, element) !== null;
  });
  if (editorBacked) {
    return {
      holder: (editorBacked.closest(BLANK_HOLDER_SELECTOR) as HTMLElement | null) ?? editorBacked.parentElement,
      textarea: editorBacked,
      editable: null,
      editorId: editorBacked.id || editorBacked.name,
      dataId: readDataId(editorBacked),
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

/**
 * 隐藏 textarea 旁边的 UEditor 容器（`div.edui-editor`）。
 *
 * UEditor 把编辑器插在原型 textarea 的前面（通常还包一层 `.edui-default`），
 * 用它来确认「这个隐藏域不是普通 textarea，而是被编辑器接管的」。只查 DOM 不碰
 * `UE.getEditor`：那个函数在实例不存在时会**新建**一个编辑器，扫描阶段不能这么干。
 */
function editorContainer(host: Element): Element | null {
  let node: Element | null = host.previousElementSibling;
  for (let step = 0; node && step < 2; step += 1) {
    if (node.matches('.edui-editor') || node.querySelector('.edui-editor')) return node;
    node = node.previousElementSibling;
  }
  const parent = host.parentElement;
  if (!parent) return null;
  const editors = queryAll(parent, '.edui-editor').filter((editor) => !editor.contains(host));
  // 同一容器里挂了多个编辑器时认不出哪个属于这个 textarea，宁可当作没有
  return editors.length === 1 ? (editors[0] ?? null) : null;
}

export function readBlankAnswers(slots: readonly BlankSlot[]): string {
  return slots
    .map((slot) => {
      const fromEditor = readEditorContent(slot.editorId, slot.input);
      if (fromEditor) return fromEditor;
      return readControlValue(slot.input ?? slot.editable);
    })
    .filter(Boolean)
    .join('｜');
}

export function readEssayAnswer(slot: EssaySlot | null): string {
  if (!slot) return '';
  const fromEditor = readEditorContent(slot.editorId, slot.textarea);
  if (fromEditor) return fromEditor;
  return readControlValue(slot.textarea ?? slot.editable);
}

/**
 * 写入编辑器：优先直接写 iframe 里的 contenteditable body（实验题作业页唯一拿得到的入口），
 * 拿不到再退回 UEditor 实例的 setContent。
 */
export function writeEditorContent(editorId: string, text: string, host?: Element | null): boolean {
  const html = textToEditorHtml(text);
  const body = iframeEditableBody(host);
  if (body) {
    try {
      body.focus?.();
      body.innerHTML = html;
      // 直接改 DOM 不会触发 UEditor 绑在 iframe body 上的监听（字数统计、脏标记），补上事件；
      // 保存时页面 sync() 会从这个 body 取内容写回隐藏 textarea。
      for (const type of ['input', 'keyup']) {
        body.dispatchEvent(new Event(type, { bubbles: true }));
      }
      return true;
    } catch {
      return false;
    }
  }

  const editor = getUEditor(editorId, host);
  if (!editor?.setContent) return false;
  try {
    editor.setContent(html);
    editor.fireEvent?.('contentChange');
    return true;
  } catch {
    return false;
  }
}
