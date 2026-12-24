import type { QuestionKind } from '../domain/types';
import { normalizeInlineWhitespace } from '../utils/text';
import { parseLeadingNumber, queryAll, textOf } from '../utils/dom';

/** 学习通历史数字题型（input[name="type<qid>"] / .TiMu[data]） */
const NUMERIC_KINDS: Readonly<Record<string, QuestionKind>> = {
  '0': 'single',
  '1': 'multiple',
  '2': 'blank',
  '3': 'judge',
  '4': 'essay',
  // 18 为口语题、26 为写作题，界面上都按简答处理；24 为选词填空，按填空处理
  '18': 'essay',
  '24': 'blank',
  '26': 'essay',
  // 9 / 10 在页面 syncAnswer 里和 2（填空）走同一条 answerEditor<qid><i> 同步路径
  '9': 'blank',
  '10': 'blank',
};

const KIND_PATTERNS: readonly [RegExp, QuestionKind][] = [
  [/(?:多选|多项选择|不定项)/u, 'multiple'],
  [/(?:单选|单项选择|选择题)/u, 'single'],
  [/(?:填空|选词填空|完形填空)/u, 'blank'],
  [/(?:判断|是非)/u, 'judge'],
  [/(?:简答|问答|论述|名词解释|材料分析|计算题|主观题|写作|口语|实验)/u, 'essay'],
];

export function detectKindFromText(...values: readonly (string | null | undefined)[]): QuestionKind | null {
  const text = normalizeInlineWhitespace(values.filter(Boolean).join(' '));
  if (!text) return null;
  for (const [pattern, kind] of KIND_PATTERNS) {
    if (pattern.test(text)) return kind;
  }
  return null;
}

export function detectKindFromNumber(value: string | null | undefined): QuestionKind | null {
  const key = normalizeInlineWhitespace(value ?? '');
  if (!key) return null;
  return NUMERIC_KINDS[key] ?? null;
}

/** 题号常常自带题型标注：`1. (单选题, 1.0分)` */
export function detectKindFromLabel(label: string): QuestionKind | null {
  return detectKindFromText(label);
}

function readHiddenValue(container: Element, selector: string): string {
  const input = container.querySelector<HTMLInputElement>(selector);
  return normalizeInlineWhitespace(input?.value ?? '');
}

/**
 * 向上 / 向前找最近的题型分组标题。
 *
 * 答题页把「一. 单选题（共4题）」渲染成与题目块同级的 `h3.newTestType`；试卷页用
 * `h2.type_tit` 且包在 `.mark_table` 里。两者都在题目块的**前面**，所以先看前兄弟，
 * 再逐层向上找，命中即止。
 */
export function readGroupHeading(container: Element): string {
  let node: Element | null = container;
  for (let depth = 0; node && depth < 5; depth += 1) {
    let sibling = node.previousElementSibling;
    for (let step = 0; sibling && step < 12; step += 1) {
      if (sibling.matches('.newTestType, .type_tit, .mark_item > .type_tit')) {
        const text = textOf(sibling);
        if (text) return text;
      }
      sibling = sibling.previousElementSibling;
    }
    node = node.parentElement;
  }
  return '';
}

export interface KindResolution {
  readonly kind: QuestionKind;
  readonly label: string;
  readonly source: string;
}

/**
 * 判定题型，按「最权威 → 最兜底」的顺序：
 *
 * 1. 隐藏域 `typeName<qid>`（服务端渲染，几乎不会错）
 * 2. 隐藏域 `type<qid>` 的数字题型
 * 3. 题干里的 `【单选题】` / 题号后的 `(单选题, 1.0分)`
 * 4. `.TiMu[data]` 的数字（作业页把 qtype 挂在容器上）
 * 5. 分组标题
 * 6. 从控件反推（radio/checkbox/输入框）
 *
 * 第 1、2 步都要求名字里带 qid，避免读到别的题的隐藏域。
 */
export function resolveKind(container: Element, qid: string): KindResolution {
  const candidates: { value: string; source: string; kind: QuestionKind | null }[] = [];

  if (qid) {
    candidates.push({
      value: readHiddenValue(container, `input[name="typeName${qid}"]`),
      source: 'typeName',
      kind: detectKindFromText(readHiddenValue(container, `input[name="typeName${qid}"]`)),
    });
    // 作业页（实验题那一类）没有 typeXxx，只有 answertypeXxx；数字口径与 typeXxx 一致
    const numeric = readHiddenValue(container, `input[name="type${qid}"]`) ||
      readHiddenValue(container, `input[name="answertype${qid}"]`);
    candidates.push({ value: numeric, source: 'type', kind: detectKindFromNumber(numeric) });
  }

  const markerText = [
    textOf(container.querySelector('.newZy_TItle')),
    textOf(container.querySelector('.colorShallow')),
    textOf(container.querySelector('.question-type')),
    textOf(container.querySelector('.type_tit')),
  ]
    .filter(Boolean)
    .join(' ');
  candidates.push({ value: markerText, source: 'marker', kind: detectKindFromText(markerText) });

  const timu = container.matches('.TiMu') ? container : container.querySelector('.TiMu');
  const timuData = timu?.getAttribute('data') ?? '';
  candidates.push({
    value: timuData,
    source: 'timu-data',
    kind: detectKindFromNumber(timuData),
  });

  const heading = readGroupHeading(container);
  candidates.push({ value: heading, source: 'heading', kind: detectKindFromText(heading) });

  for (const candidate of candidates) {
    if (candidate.kind) {
      // type / answertype / timu-data 存的是数字编码，直接当标签会显示成「简答题 · 4」；
      // 有可读标注就取标注，没有就留空，让标签只显示题型本名
      const numericSource = candidate.source === 'type' || candidate.source === 'timu-data';
      const label = numericSource ? markerText || heading : candidate.value || heading;
      return { kind: candidate.kind, label, source: candidate.source };
    }
  }

  // 兜底：从控件形态反推
  if (queryAll(container, 'input[type="checkbox"]').length > 0) {
    return { kind: 'multiple', label: '多选', source: 'dom' };
  }
  if (queryAll(container, 'input[type="radio"]').length > 0) {
    return { kind: 'single', label: '单选', source: 'dom' };
  }
  const optionTexts = queryAll(container, '.answerBg, .Zy_ulTop > li, li[role="radio"], li[role="checkbox"]')
    .map((option) => textOf(option))
    .filter(Boolean);
  if (
    optionTexts.length === 2 &&
    optionTexts.every((text) => /(?:正确|错误|对|错|√|×|true|false)/iu.test(text))
  ) {
    return { kind: 'judge', label: '判断', source: 'dom' };
  }
  if (queryAll(container, 'textarea, [contenteditable="true"], input[type="text"]').length > 0) {
    // 没有题型标注又有输入框：题干短、单空按填空，多行按简答
    const editable = container.querySelector('textarea, [contenteditable="true"]');
    if (editable) return { kind: 'essay', label: '简答', source: 'dom' };
    return { kind: 'blank', label: '填空', source: 'dom' };
  }
  return { kind: 'single', label: '单选', source: 'fallback' };
}

/** 页面上是否出现了「可作答」的题目容器（用于判断是否挂载面板） */
export const QUESTION_CONTAINER_SELECTORS = [
  '.singleQuesId',
  '.questionLi',
  '.TiMu.newTiMu',
  '.TiMu',
] as const;

export function parseNumberFromTitle(container: Element): number | null {
  const index = container.querySelector('i.fl, .mark_name > i, .index, .question-index');
  const fromIndex = parseLeadingNumber(textOf(index));
  if (fromIndex !== null) return fromIndex;
  return parseLeadingNumber(textOf(container.querySelector('.Zy_TItle, .mark_name')));
}
