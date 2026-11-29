import { normalizeInlineWhitespace } from '../utils/text';
import { textOf } from '../utils/dom';
import { decodeCxSecretText } from './cxsecret-decoder';

/** 题型标记：题干与「【单选题】」通常同处一个容器，是最稳定的结构特征 */
const TYPE_MARKER_SELECTOR = '.newZy_TItle, .colorShallow, [class*="ztType"], [class*="TestType"]';

/** 题干容器候选（当前版本 → 历史版本） */
const STEM_SELECTORS = [
  '.fontLabel',
  '.Zy_TItle',
  '.mark_name',
  '.question-title',
  '.questionStem',
  '.question-content',
  '.qtContent',
] as const;

/** 需要从题干里剔除的非题干节点 */
const EXCLUDE_SELECTOR = [
  'script',
  'style',
  'ul',
  'ol',
  'select',
  'textarea',
  '.num_option',
  '.num_option_dx',
  '.mark_answer',
  '.newZy_TItle',
  '.colorShallow',
  '.newAnswerBx',
  '.marking_dui',
  '.marking_cuo',
  '.marking_bandui',
  '[class*="TestType"]',
  '[class*="ztType"]',
].join(',');

const BARE_INDEX = /^\s*\d{1,3}\s*$/u;

function hasStemContent(element: Element): boolean {
  if (element.querySelector('img') !== null) return true;
  return Boolean((element.textContent ?? '').replace(/\u00a0/g, ' ').trim());
}

/** 克隆题干容器并剔除题号、题型标记、选项列表，图片保留为可读占位 */
function prune(element: Element): string {
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll(EXCLUDE_SELECTOR).forEach((node) => node.parentNode?.removeChild(node));

  // 纯数字的序号节点（<i class="fl">1</i>）不是题干内容
  clone.querySelectorAll('i, em, .fl, [class*="index"], [class*="number"]').forEach((node) => {
    if (BARE_INDEX.test(node.textContent ?? '')) node.parentNode?.removeChild(node);
  });

  clone.querySelectorAll('img').forEach((image) => {
    const replacement = clone.ownerDocument?.createTextNode('【图片】');
    if (replacement) image.parentNode?.replaceChild(replacement, image);
  });

  return normalizeInlineWhitespace(clone.textContent ?? '');
}

/** 去掉题干开头可能残留的题号与题型前缀 */
function stripStemPrefix(text: string): string {
  return text
    .replace(/^\s*\d{1,3}\s*[.、．)）]\s*/u, '')
    .replace(/^\s*【[^】]{0,14}】/u, '')
    .replace(/^\s*[(（]\s*(?:单选题|多选题|判断题|填空题|简答题|单项选择题|多项选择题)[^)）]*[)）]\s*/u, '')
    .trim();
}

export interface StemReading {
  readonly text: string;
  /** 题干所在元素，用于字体解码的作用域判定 */
  readonly holder: Element | null;
}

/**
 * 分层定位题干：
 * 1. 题型标记的父元素（`【单选题】` 与题干同级）
 * 2. 已知题干类名（`.fontLabel` → `.Zy_TItle` → `.mark_name` …）
 * 3. 整个题目容器剔除选项后的剩余文本
 *
 * 每一步读到的文本都会按 `font-cxsecret` 作用域解码，避免把「中悢共产党」这类
 * 混淆字原样喂给 AI。
 */
export function readStem(container: Element): StemReading {
  const marker = container.querySelector(TYPE_MARKER_SELECTOR);
  const markerParent = marker?.parentElement ?? null;

  const holders: Element[] = [];
  if (markerParent && container.contains(markerParent)) holders.push(markerParent);
  for (const selector of STEM_SELECTORS) {
    const element = container.querySelector(selector);
    if (element && !holders.includes(element)) holders.push(element);
  }
  holders.push(container);

  for (const holder of holders) {
    if (!hasStemContent(holder)) continue;
    const raw = prune(holder);
    const text = stripStemPrefix(decodeCxSecretText(raw, holder));
    if (text) return { text, holder };
  }
  return { text: '', holder: null };
}

/** 供面板展示的题干短摘要 */
export function stemPreview(text: string, max = 60): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

export { textOf };
