import type { ChoiceOption, QuestionTarget } from '../domain/types';
import { normalizeInlineWhitespace } from '../utils/text';
import { clickLikeUser } from './dom-actions';

const SINGLE_MARKER = '.check_answer';
const MULTIPLE_MARKER = '.check_answer_dx';

/** 隐藏域的字母顺序按页面点击顺序写，比较前统一排序 */
function sortLetters(value: string): string {
  return Array.from(new Set(value.toUpperCase().split(''))).sort().join('');
}

/**
 * 某个选项提交时隐藏域里应写入的码。
 *
 * 老页面 `data` 就是选项字母；新版页面 `data` 可能是打乱后的混淆码，隐藏域跟随
 * `data` 而不是界面字母。兜底写隐藏域时必须写这个码，不能把界面字母直接塞进去。
 */
function optionToken(option: ChoiceOption): string {
  const keyed =
    option.element.querySelector('.num_option, .num_option_dx, .option-letter, .option-index') ??
    option.element.querySelector('span[data]');
  const raw = normalizeInlineWhitespace(
    keyed?.getAttribute('data') ?? keyed?.getAttribute('data-option') ?? '',
  );
  return raw || option.key;
}

/** 一组界面字母对应的隐藏域提交码（按字母顺序拼接，便于比较） */
function expectedHiddenToken(target: QuestionTarget, keys: readonly string[]): string {
  return [...new Set(keys)]
    .map((key) => {
      const option = target.options.find((item) => item.key === key);
      return option ? optionToken(option) : key;
    })
    .sort()
    .join('');
}

function markerFor(kind: QuestionTarget['kind']): string {
  return kind === 'multiple' ? MULTIPLE_MARKER : SINGLE_MARKER;
}

function isOptionSelected(option: ChoiceOption, marker: string): boolean {
  const element = option.element;
  if (element.querySelector(marker)) return true;
  if (element.classList.contains(marker.slice(1))) return true;
  if (element.getAttribute('aria-checked') === 'true') return true;
  return element.querySelector('input:checked') !== null;
}

/** 回读某题当前选中的字母（升序拼接），用于校验与「跳过已答」 */
export function readSelectedKeys(target: QuestionTarget): string {
  const marker = markerFor(target.kind);
  return target.options
    .filter((option) => isOptionSelected(option, marker))
    .map((option) => option.key)
    .sort()
    .join('');
}

function hiddenInput(target: QuestionTarget): HTMLInputElement | null {
  if (!target.qid) return null;
  return target.container.querySelector<HTMLInputElement>(
    `#answer${target.qid}, input[name="answer${target.qid}"]`,
  );
}

/**
 * 点击失败时的兜底：手工复刻 addChoice 的效果。
 *
 * 学习通提交时读的是隐藏域 `#answer<qid>` 的值，因此只要把隐藏域与界面状态一起改对，
 * 表单提交仍然会带上答案。这条路径不会触发页面的即时保存逻辑，所以结果里会明确
 * 标注「已按隐藏域兜底」，提醒用户提交前核对。
 */
function forceSelect(target: QuestionTarget, keys: readonly string[]): void {
  const marker = markerFor(target.kind);
  const className = marker.slice(1);

  for (const option of target.options) {
    const wanted = keys.includes(option.key);
    const holders = [option.element, ...Array.from(option.element.querySelectorAll('.num_option, .num_option_dx'))];
    for (const holder of holders) {
      if (wanted) holder.classList.add(className);
      else holder.classList.remove(className);
    }
    option.element.setAttribute('aria-checked', wanted ? 'true' : 'false');
    option.element.querySelectorAll<HTMLInputElement>('input').forEach((input) => {
      input.checked = wanted;
    });
  }

  const hidden = hiddenInput(target);
  if (hidden) {
    hidden.value = keys
      .map((key) => {
        const option = target.options.find((item) => item.key === key);
        return option ? optionToken(option) : key;
      })
      .join('');
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

export interface ChoiceApplyResult {
  readonly ok: boolean;
  readonly actual: string;
  readonly message: string;
}

/**
 * 把目标字母落到页面上。
 *
 * 单选 / 判断：只点目标项（页面自己的 addChoice 会顺手取消同题其它选项）；目标已选中
 * 时不再点，避免把已选变成「取消选中」。
 *
 * 多选：目标项没选就点，非目标项选了就点掉，其余不动——全量点一遍会把正确选项点掉。
 */
export function applyChoice(target: QuestionTarget, keys: readonly string[]): ChoiceApplyResult {
  const expected = [...new Set(keys)].filter(Boolean).sort().join('');
  const wanted = target.options.filter((option) => expected.includes(option.key));
  if (wanted.length === 0) {
    return { ok: false, actual: readSelectedKeys(target), message: '页面上没有对应字母的选项' };
  }

  const marker = markerFor(target.kind);
  const multi = target.kind === 'multiple';

  for (const option of target.options) {
    const shouldSelect = expected.includes(option.key);
    const selected = isOptionSelected(option, marker);
    if (shouldSelect && !selected) clickLikeUser(option.element);
    else if (!shouldSelect && selected && multi) clickLikeUser(option.element);
  }

  const expectedToken = expectedHiddenToken(target, expected.split(''));
  let actual = readSelectedKeys(target);
  const hiddenValue = normalizeInlineWhitespace(hiddenInput(target)?.value ?? '');
  // 隐藏域才是提交时真正发出去的值，但新版页面的隐藏域是 data 混淆码：
  // 只有界面选中态不可识别（actual 为空）时才用它兜底，界面明明选中了别的项不能算成功
  if (
    actual === expected ||
    (!actual && (sortLetters(hiddenValue) === expected || sortLetters(hiddenValue) === expectedToken))
  ) {
    return { ok: true, actual: actual || hiddenValue, message: '' };
  }

  // 页面没有绑定 onclick（或 handler 失效）时用隐藏域兜底
  forceSelect(target, expected.split(''));
  actual = readSelectedKeys(target);
  const afterForce = normalizeInlineWhitespace(hiddenInput(target)?.value ?? '');
  if (
    actual === expected ||
    (!actual && (sortLetters(afterForce) === expected || sortLetters(afterForce) === expectedToken))
  ) {
    return { ok: true, actual: actual || afterForce, message: '页面点击未生效，已按隐藏域兜底，提交前请确认' };
  }
  return { ok: false, actual, message: `期望 ${expected}，实际 ${actual || '空'}` };
}
