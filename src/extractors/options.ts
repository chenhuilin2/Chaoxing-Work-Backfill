import type { ChoiceOption } from '../domain/types';
import { normalizeInlineWhitespace } from '../utils/text';
import { isHidden, queryAll } from '../utils/dom';
import { decodeCxSecretText } from './cxsecret-decoder';

/**
 * 选项容器候选。前四个带 `onclick` 的候选覆盖了答题页（addChoice /
 * addMultipleChoice）与试卷页（saveSingleSelect / clickSaveMultiSelect），
 * 后三个是没有 onclick 的静态结构。
 */
const OPTION_SELECTORS = [
  'li[onclick*="addChoice"]',
  'li[onclick*="addMultipleChoice"]',
  'li[onclick*="saveSingleSelect"]',
  'li[onclick*="clickSaveMultiSelect"]',
  '.answerBg',
  '.Zy_ulTop > li',
  '.mark_letter > li',
  'li[role="radio"]',
  'li[role="checkbox"]',
] as const;

const KEY_SELECTOR = '.num_option, .num_option_dx, .option-letter, .option-index';

function readKey(option: Element, index: number): string {
  const keyed = option.querySelector(KEY_SELECTOR) ?? option.querySelector('span[data]');
  // 优先读界面上真正显示的字母。新版答题页会把选项的 data 写成打乱后的混淆码
  // （实测 `<span data="D">B</span>` / `<span data="B">C</span>`），而解析页与
  // 答案汇总里的 A/B/C/D 指的是界面显示字母；按 data 取会点到别的选项上。
  const visible = normalizeInlineWhitespace(keyed?.textContent ?? '');
  const fromVisible = visible.match(/^([A-Za-z])(?:\s*[.、．:：)）]|\s|$)/u)?.[1];
  if (fromVisible) return fromVisible.toUpperCase();

  const raw = normalizeInlineWhitespace(
    keyed?.getAttribute('data') ?? keyed?.getAttribute('data-option') ?? '',
  );

  // 只认「单个字母」或「字母 + 分隔符」的形式。判断题某些版本把 data 写成
  // true/false，若按「第一个字母」去取会得到 T/F，与页面上的 A/B 完全对不上。
  const direct = raw.match(/^([A-Za-z])(?:\s*[.、．:：)）].*)?$/u)?.[1];
  if (direct) return direct.toUpperCase();

  // 拿不到可见字母也没有可用 data 时，退回位置序号：界面选项字母就是按顺序排的。
  // 不再用 aria-label：新版 aria-label 的首字母取自被打乱的 data，并非界面字母。
  return String.fromCharCode(65 + index);
}

/** 选项正文：试卷页在 `.answer_p`，答题页在 `a.after`，其余取整块并剥掉「A、」前缀 */
function readText(option: Element): string {
  const direct =
    option.querySelector('.answer_p') ??
    option.querySelector('a.after') ??
    option.querySelector('.option-content, .option-text');
  const source = direct ?? option;
  const text = decodeCxSecretText(normalizeInlineWhitespace(source.textContent ?? ''), option)
    .replace(/^\s*[A-Za-z]\s*[.、．:：)）]\s*/u, '')
    .trim();
  if (text) return text;

  // 图片选项没有文字：用 alt 或占位符，别把选项整条丢掉（丢掉会导致选择题判为不可填）
  const image = option.querySelector('img');
  if (image) return normalizeInlineWhitespace(image.getAttribute('alt') ?? '') || '【图片】';
  return normalizeInlineWhitespace(option.getAttribute('aria-label') ?? '').replace(/^[A-Za-z]\s*/u, '');
}

export interface OptionReading {
  readonly options: ChoiceOption[];
  /** 命中的选择器，便于诊断「选项一个都没取到」 */
  readonly selector: string;
}

/**
 * 读取题干下的选项。
 *
 * 先按候选逐个尝试，**命中第一个能取到 ≥2 个选项的选择器就停**：学习通同一页面上
 * 往往同时存在 `.answerBg` 与 `li[onclick]` 两套标记，若不早停会重复计数（每个选项
 * 被算两次）。只有全部候选都不足 2 个时，才退回「取到 1 个也算」的结果。
 */
export function readOptions(container: Element): OptionReading {
  let singleHit: OptionReading | null = null;

  for (const selector of OPTION_SELECTORS) {
    const elements = queryAll(container, selector).filter((element) => !isHidden(element));
    if (elements.length < 2) {
      if (elements.length === 1 && !singleHit) {
        const element = elements[0];
        if (element) {
          singleHit = {
            options: [{ key: readKey(element, 0), text: readText(element), element: element as HTMLElement }],
            selector,
          };
        }
      }
      continue;
    }

    const options: ChoiceOption[] = [];
    const seen = new Set<Element>();
    elements.forEach((element, index) => {
      if (seen.has(element)) return;
      seen.add(element);
      const text = readText(element);
      // 没有正文的选项是占位节点，跳过；但保留唯一选项的情况在下面兜底
      if (!text) return;
      options.push({ key: readKey(element, index), text, element: element as HTMLElement });
    });
    if (options.length >= 2) {
      const sorted = [...options].sort((left, right) => left.key.localeCompare(right.key));
      return { options: sorted, selector };
    }
  }

  if (singleHit) return singleHit;
  return { options: [], selector: '' };
}

/** 从选项里找文本包含指定关键字的那个（判断题「对/错」、选项文字匹配） */
export function findOptionByText(options: readonly ChoiceOption[], keyword: string): ChoiceOption | null {
  const needle = normalizeInlineWhitespace(keyword);
  if (!needle) return null;
  return (
    options.find((option) => option.text === needle) ??
    options.find((option) => option.text.includes(needle)) ??
    options.find((option) => needle.includes(option.text) && option.text.length >= 2) ??
    null
  );
}
