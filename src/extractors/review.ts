import type { QuestionKind } from '../domain/types';
import { QUESTION_KIND_LABELS } from '../domain/types';
import { serializeAnswerExport, type AnswerExport } from '../answers/export';
import { normalizeInlineWhitespace, normalizeWhitespace } from '../utils/text';
import { isHidden, queryAll } from '../utils/dom';
import { collectDocuments } from '../utils/frames';
import { collectContainers, readPageTitle, resolveQid } from './scan';
import { detectKindFromText, parseNumberFromTitle, resolveKind } from './kind';

/**
 * 章节练习 / 章节测验的「解析页」（已批阅 / 已完成的答卷详情）自动提取正确答案。
 *
 * 学习通把解析页渲染成每道题一块：题干、选项之后跟「我的答案」与「正确答案」。
 * 用户要「重做」刷分时，页面会清空所有选项，靠脚本回填就需要先把页面上的正确答案
 * 存下来。这里只认页面明确写出的「正确答案 / 参考答案 / 标准答案」；只有「我的答案」
 * 加一个对错图标、没有正确答案文本的题（且答错或部分正确）不猜、不回填。
 *
 * 结构覆盖新旧两套模板：
 * - 章节测验解析：`.newAnswerBx .correctAnswerBx .correctAnswer .answerCon`
 *   （简答题的正文在第二个同名 `.correctAnswer` 里，因此取第一个非空）
 * - 试卷 / 作业批阅：`.mark_answer .mark_key .colorGreen`（含 `.stuAnswerContent` 等）
 * - 填空题：`.mark_fill dd`，多空用「｜」拼接
 * - 其它未知结构：按「正确答案：」标签文本就近读取（标签自身 → 父级 → 兄弟）
 */

export interface ReviewAnswer {
  readonly number: number;
  readonly kind: QuestionKind;
  readonly answer: string;
}

export interface ReviewAnswers {
  readonly title: string;
  readonly answers: readonly ReviewAnswer[];
  /** 解析页上扫到「正确答案」区块的题目数，用于提示还有几道没提取到 */
  readonly total: number;
}

const ANSWER_LABELS = '正确答案|参考答案|标准答案';
const LABEL_PATTERN = new RegExp(ANSWER_LABELS, 'u');
const LABEL_PREFIX = new RegExp(`^(?:${ANSWER_LABELS})\\s*[:：]?\\s*`, 'u');
/** 跟在正确答案后面的其它区块（解析 / 我的答案等），读到这些就停下 */
const OTHER_SECTION_SPLIT =
  /\s*(?:我的答案|你的答案|学生答案|答案解析|解析|分析|知识点|得分)\s*[:：]/u;
const USER_ANSWER_TEXT = /我的答案|你的答案|学生答案/u;

const CORRECT_SELECTORS = [
  '.correctAnswerBx .answerCon',
  '.correctAnswer .answerCon',
  '.correctAnswerContent',
  '.rightAnswerContent',
  '.mark_answer .mark_key .colorGreen .stuAnswerContent',
  '.mark_answer .mark_key .colorGreen .rightAnswerContent',
  '.mark_answer .mark_key .colorGreen',
  '.correctAnswerBx',
  '.correctAnswer',
] as const;

const FILL_CORRECT_SELECTORS = [
  '.mark_answer .mark_fill dd.colorGreen',
  '.mark_answer .mark_fill.colorGreen dd',
  '.mark_fill dd.colorGreen',
  '.mark_fill.colorGreen dd',
] as const;

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/giu, ' ')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&amp;/giu, '&');
}

function hiddenStyle(element: Element): boolean {
  const style = element.getAttribute('style') ?? '';
  return /display\s*:\s*none/iu.test(style);
}

/** 节点自身或它到 container 之间的任一层被 inline 隐藏 */
function isHiddenWithin(element: Element, container: Element): boolean {
  let node: Element | null = element;
  while (node && node !== container.parentElement) {
    if (isHidden(node) || hiddenStyle(node)) return true;
    node = node.parentElement;
  }
  return false;
}

/** 去掉元素里 `display:none` / `[hidden]` 的子树后再拼文本，避免读到隐藏的答案模板 */
function visibleElementClone(element: Element): Element | null {
  try {
    const clone = element.cloneNode(true) as Element;
    clone.querySelectorAll('*').forEach((node) => {
      const tag = node.tagName?.toUpperCase() ?? '';
      if (SKIP_TAGS.has(tag) || isHidden(node) || hiddenStyle(node)) {
        node.parentNode?.removeChild(node);
      }
    });
    return clone;
  } catch {
    return null;
  }
}

/** 元素正文：块级换行保留成 \n，标签剥掉、实体还原（简答题多段答案需要换行） */
function richTextOf(element: Element): string {
  const source = visibleElementClone(element) ?? element;
  const inner = typeof source.innerHTML === 'string' ? source.innerHTML : '';
  if (!inner) return normalizeWhitespace(source.textContent ?? '');
  const spaced = inner
    .replace(/<\s*br\s*\/?>/giu, '\n')
    .replace(/<\/\s*(?:p|div|li|h[1-6]|tr|dd|dt)\s*>/giu, '\n')
    .replace(/<[^>]*>/gu, '');
  return normalizeWhitespace(decodeEntities(spaced));
}

function stripAnswerLabel(text: string): string {
  return normalizeWhitespace(text.replace(LABEL_PREFIX, '')).trim();
}

/** 文本里「正确答案」标签之后的部分；标签不在开头（同块里先出现我的答案）也能取到 */
function residualAfterLabel(text: string): string {
  const matched = text.match(
    new RegExp(`(?:^|[\\s>])(?:${ANSWER_LABELS})\\s*[:：]?\\s*([\\s\\S]*)$`, 'u'),
  );
  if (!matched?.[1]) return '';
  return cutOtherSections(matched[1]).trim();
}

function cutOtherSections(text: string): string {
  const matched = text.match(OTHER_SECTION_SPLIT);
  if (!matched || matched.index === undefined) return text;
  return text.slice(0, matched.index);
}

function normalizeKindAnswer(raw: string, kind: QuestionKind): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (kind === 'essay') return trimmed.replace(/\n{3,}/gu, '\n\n');
  const inline = normalizeInlineWhitespace(trimmed);
  if (!inline) return '';
  if (kind === 'judge') {
    if (/^(?:正确|对|是|真|√|✓|true|t|yes|y)$/iu.test(inline)) return '对';
    if (/^(?:错误|错|否|假|×|✕|x|false|f|no|n)$/iu.test(inline)) return '错';
    return inline;
  }
  if (kind === 'single' || kind === 'multiple') {
    const letters = inline.replace(/[\s,，、;；/|]+/gu, '').toUpperCase();
    if (/^[A-H]{1,8}$/u.test(letters)) return Array.from(new Set(letters)).sort().join('');
    return inline;
  }
  return inline;
}

function readBySelectors(container: Element, kind: QuestionKind): string {
  const collect = (selectors: readonly string[], join: boolean): string => {
    for (const selector of selectors) {
      const texts: string[] = [];
      for (const element of queryAll(container, selector)) {
        if (isHiddenWithin(element, container)) continue;
        const text = normalizeKindAnswer(stripAnswerLabel(richTextOf(element)), kind);
        if (!text) continue;
        if (!join) return text;
        texts.push(text);
      }
      if (join && texts.length > 0) return Array.from(new Set(texts)).join('｜');
    }
    return '';
  };

  if (kind === 'blank') {
    const fill = collect(FILL_CORRECT_SELECTORS, true);
    if (fill) return fill;
  }
  return collect(CORRECT_SELECTORS, kind === 'blank');
}

/** 直接子节点里带「正确答案」文本的元素（标签可能包在 span/div 里，也可能和答案同节点） */
function labelElements(container: Element): Element[] {
  const hits: Element[] = [];
  for (const element of queryAll<HTMLElement>(container, '*')) {
    const tag = element.tagName?.toUpperCase() ?? '';
    if (SKIP_TAGS.has(tag)) continue;
    if (isHiddenWithin(element, container)) continue;
    let hit = false;
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType !== 3) continue;
      if (LABEL_PATTERN.test(String(child.nodeValue ?? ''))) {
        hit = true;
        break;
      }
    }
    if (hit) hits.push(element);
  }
  return hits;
}

function readFromLabelElement(
  labelElement: Element,
  container: Element,
  kind: QuestionKind,
): string {
  // 1) 标签与答案同节点：`<span>正确答案：B</span>`，或整块文本里「正确答案：」在中间
  const own = normalizeKindAnswer(residualAfterLabel(richTextOf(labelElement)), kind);
  if (own) return own;

  // 2) 父级块：`<div class="correctAnswer">正确答案：</div>` 的下一个同名块，
  //    或 `<span>正确答案：</span><span>C</span>` 同父级 —— 父级文本去掉标签就是答案。
  //    父级里若还包含「我的答案」就不整块取，避免把用户答案当成正确答案。
  let node = labelElement.parentElement;
  for (let depth = 0; node && depth < 4 && node !== container; depth += 1) {
    if (isHiddenWithin(node, container)) {
      node = node.parentElement;
      continue;
    }
    const full = richTextOf(node);
    if (!USER_ANSWER_TEXT.test(full)) {
      const residual = normalizeKindAnswer(residualAfterLabel(full), kind);
      if (residual) return residual;
    }
    node = node.parentElement;
  }

  // 3) 标签元素自己的后续兄弟节点（标签与答案各是一个 span / div 的紧凑结构）
  let sibling = labelElement.nextElementSibling;
  for (let step = 0; sibling && step < 6; step += 1, sibling = sibling.nextElementSibling) {
    if (isHiddenWithin(sibling, container)) continue;
    const text = richTextOf(sibling);
    if (USER_ANSWER_TEXT.test(text) || /答案解析/u.test(text)) continue;
    const answer = normalizeKindAnswer(stripAnswerLabel(cutOtherSections(text)), kind);
    if (answer) return answer;
  }
  return '';
}

function readCorrectAnswer(container: Element, kind: QuestionKind): string {
  const bySelector = readBySelectors(container, kind);
  if (bySelector) return bySelector;
  for (const element of labelElements(container)) {
    const answer = readFromLabelElement(element, container, kind);
    if (answer) return answer;
  }
  return '';
}

function resolveReviewKind(container: Element, qid: string): QuestionKind {
  const resolved = resolveKind(container, qid);
  if (resolved.source !== 'fallback') return resolved.kind;
  return (
    detectKindFromText(
      container.getAttribute('typeName') ?? '',
      container.getAttribute('typename') ?? '',
      container.getAttribute('data-question-type') ?? '',
    ) ?? resolved.kind
  );
}

/** 该题块是否属于解析页（带「正确答案」文字，或有正确答案容器） */
function looksLikeReviewQuestion(container: Element): boolean {
  if (LABEL_PATTERN.test(container.textContent ?? '')) return true;
  return (
    container.querySelector(
      '.correctAnswerBx, .correctAnswerContent, .correctAnswer, .rightAnswerContent, .mark_answer .mark_key .colorGreen',
    ) !== null
  );
}

/**
 * 扫描所有同源文档，提取解析页上的正确答案。
 *
 * 普通答题页 / 已清空的重做页没有「正确答案」文本，返回空列表；只有带正确答案的
 * 题目才产出条目，题号缺失时按扫描顺序补位。
 */
export function readReviewAnswers(root: Document = document): ReviewAnswers {
  const answers: ReviewAnswer[] = [];
  let total = 0;
  let title = '';

  for (const doc of collectDocuments(root)) {
    let docTitle = '';
    for (const container of collectContainers(doc)) {
      if (isHidden(container)) continue;
      if (!looksLikeReviewQuestion(container)) continue;
      total += 1;
      const qid = resolveQid(container);
      const kind = resolveReviewKind(container, qid);
      const answer = readCorrectAnswer(container, kind);
      if (!answer) continue;
      const number = parseNumberFromTitle(container) ?? total;
      answers.push({ number, kind, answer });
      if (!docTitle) docTitle = readPageTitle(doc);
    }
    if (!title && docTitle) title = docTitle;
  }

  return { title, answers, total };
}

/**
 * 把解析页提取到的正确答案整理成「粘贴答案」输入框的内容。
 *
 * 用与「导出答案」相同的 `{ title, answers: [{ number, type, answer }] }` JSON：
 * 简答题的多段答案能保留换行，导回来时与解析器 / 匹配器完全兼容。
 */
export function buildReviewAnswerText(result: ReviewAnswers, title = ''): string {
  const exported: AnswerExport = {
    title: (title || result.title).trim(),
    answers: result.answers.map((item) => ({
      number: item.number,
      type: QUESTION_KIND_LABELS[item.kind],
      answer: item.answer,
    })),
  };
  return serializeAnswerExport(exported);
}
