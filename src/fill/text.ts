import type { BlankSlot, QuestionTarget } from '../domain/types';
import { readBlankAnswers, readEssayAnswer, writeEditorContent } from '../extractors/controls';
import { normalizeInlineWhitespace } from '../utils/text';
import { setNativeValue, triggerSave, writeEditable } from './dom-actions';

export interface TextApplyResult {
  readonly ok: boolean;
  readonly actual: string;
  readonly message: string;
}

function sameText(left: string, right: string): boolean {
  const normalize = (value: string) =>
    normalizeInlineWhitespace(value)
      .replace(/[\s，,。.；;：:、]/gu, '')
      .toLowerCase();
  return normalize(left) === normalize(right);
}

function writeSlot(slot: BlankSlot, value: string): boolean {
  if (!value) return false;
  if (slot.editorId && writeEditorContent(slot.editorId, value, slot.input)) return true;
  if (slot.input) return setNativeValue(slot.input, value);
  if (slot.editable) return writeEditable(slot.editable, value);
  return false;
}

/**
 * 填写填空题。
 *
 * 每写完一个空立刻触发该空自己的保存（试卷页是 saveQuestion(qid, dataId)，
 * 作业页多靠 blur 自动保存），再统一回读校验。多空题答案不足时只填有值的空，
 * 并在结果里说明覆盖了几个空，避免「看起来全填了」的错觉。
 */
export function applyBlank(target: QuestionTarget, values: readonly string[]): TextApplyResult {
  let written = 0;
  for (let index = 0; index < target.blanks.length; index += 1) {
    const slot = target.blanks[index];
    if (!slot) continue;
    const value = values[index] ?? '';
    if (!value) continue;
    const ok = writeSlot(slot, value);
    if (ok) written += 1;
    triggerSave(slot.holder, target.container, target.qid, slot.dataId);
  }

  const actual = readBlankAnswers(target.blanks);
  const expected = values.filter(Boolean).join('｜');

  if (written === 0) {
    return { ok: false, actual, message: '没有找到可写入的填空控件' };
  }
  if (sameText(actual, expected) || actual.includes(values.find(Boolean) ?? '')) {
    const covered = values.filter(Boolean).length;
    return {
      ok: true,
      actual,
      message: covered < target.blanks.length ? `仅填写 ${covered}/${target.blanks.length} 个空` : '',
    };
  }
  return { ok: false, actual, message: `回读不一致：期望「${expected}」，实际「${actual}」` };
}

export function applyEssay(target: QuestionTarget, text: string): TextApplyResult {
  const slot = target.essay;
  if (!slot) return { ok: false, actual: '', message: '没有找到简答编辑器' };
  if (!text.trim()) return { ok: false, actual: '', message: '简答内容为空' };

  let ok = false;
  if (slot.editorId && writeEditorContent(slot.editorId, text, slot.textarea)) ok = true;
  else if (slot.textarea) ok = setNativeValue(slot.textarea, text);
  else if (slot.editable) ok = writeEditable(slot.editable, text);

  triggerSave(slot.holder, target.container, target.qid, slot.dataId);

  const actual = readEssayAnswer(slot);
  if (!ok && !actual) return { ok: false, actual, message: '写入简答编辑器失败' };
  if (!actual) return { ok: false, actual, message: '写入后回读为空（编辑器可能未同步）' };
  return { ok: true, actual, message: actual.length < text.length ? '回读内容短于原文，请核对' : '' };
}
