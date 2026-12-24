import type {
  AnswerBank,
  AnswerItem,
  FillPlan,
  MatchStrategy,
  QuestionKind,
  QuestionTarget,
} from '../domain/types';
import { bigrams, jaccard } from '../utils/hash';
import { normalizeStem } from '../utils/text';
import { resolveChoiceKeys, splitBlankValues } from './normalize';

const STEM_MATCH_THRESHOLD = 0.72;

function isCompatible(targetKind: QuestionKind, answerKind: QuestionKind | null): boolean {
  if (!answerKind) return true;
  if (answerKind === targetKind) return true;
  // 判断题在页面上也是「点一个选项」，与单选可互认；其余题型严格区分
  return (
    (targetKind === 'judge' && answerKind === 'single') ||
    (targetKind === 'single' && answerKind === 'judge')
  );
}

function pickByQid(
  target: QuestionTarget,
  items: readonly AnswerItem[],
  used: Set<number>,
): number | null {
  if (!target.qid) return null;
  const index = items.findIndex((item, position) => !used.has(position) && item.qid === target.qid);
  return index >= 0 ? index : null;
}

function pickByNumber(
  target: QuestionTarget,
  items: readonly AnswerItem[],
  used: Set<number>,
): number | null {
  if (target.number === null) return null;
  const index = items.findIndex(
    (item, position) =>
      !used.has(position) && item.number === target.number && isCompatible(target.kind, item.kind),
  );
  return index >= 0 ? index : null;
}

function pickByStem(
  target: QuestionTarget,
  items: readonly AnswerItem[],
  used: Set<number>,
): { index: number; score: number } | null {
  if (!target.stemKey) return null;
  const targetGrams = bigrams(target.stemKey);
  let best: { index: number; score: number } | null = null;
  items.forEach((item, position) => {
    if (used.has(position) || !item.stem) return;
    const key = normalizeStem(item.stem);
    if (!key) return;
    if (key === target.stemKey) {
      best = { index: position, score: 1 };
      return;
    }
    const score = jaccard(targetGrams, bigrams(key));
    if (score >= STEM_MATCH_THRESHOLD && (!best || score > best.score)) {
      best = { index: position, score };
    }
  });
  return best;
}

function planStatusWithoutAnswer(
  target: QuestionTarget,
  skipAnswered: boolean,
): Pick<FillPlan, 'status' | 'note'> {
  if (!target.fillable) return { status: 'unsupported', note: '页面上没有找到可写入的控件' };
  if (skipAnswered && target.existingAnswer) return { status: 'skip-filled', note: '已有作答，按设置跳过' };
  return { status: 'missing', note: '题库里没有对应答案' };
}

/**
 * 把题库答案落到页面题目上，产出可预览、可校验的回填计划。
 *
 * 匹配优先级：qid → 题号（同题型）→ 题干相似度 → 顺序兜底。
 * 「顺序兜底」只在剩余题目数与剩余答案数完全一致时启用，否则宁可留空，
 * 也不要把答案错配到别的题上——错配比不填更难发现。
 */
export function buildPlans(
  targets: readonly QuestionTarget[],
  bank: AnswerBank,
  options: { skipAnswered?: boolean } = {},
): FillPlan[] {
  const skipAnswered = options.skipAnswered ?? false;
  const used = new Set<number>();
  const assigned = new Map<number, { index: number; strategy: MatchStrategy }>();

  const assign = (targetIndex: number, answerIndex: number, strategy: MatchStrategy): void => {
    used.add(answerIndex);
    assigned.set(targetIndex, { index: answerIndex, strategy });
  };

  // 第 1 轮：qid（最可靠，题库里带 qid 时直达）
  targets.forEach((target, targetIndex) => {
    const index = pickByQid(target, bank.items, used);
    if (index !== null) assign(targetIndex, index, 'qid');
  });

  // 第 2 轮：题号 + 题型
  targets.forEach((target, targetIndex) => {
    if (assigned.has(targetIndex)) return;
    const index = pickByNumber(target, bank.items, used);
    if (index !== null) assign(targetIndex, index, 'number');
  });

  // 第 3 轮：题干相似度
  targets.forEach((target, targetIndex) => {
    if (assigned.has(targetIndex)) return;
    const hit = pickByStem(target, bank.items, used);
    if (hit) assign(targetIndex, hit.index, 'stem');
  });

  // 第 4 轮：顺序兜底
  const remainingTargets = targets
    .map((target, index) => ({ target, index }))
    .filter(({ index }) => !assigned.has(index));
  const remainingAnswers = bank.items
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => !used.has(index));
  const canPairByOrder =
    remainingTargets.length > 0 &&
    remainingTargets.length === remainingAnswers.length &&
    remainingAnswers.every(({ item }) => item.number === null && !item.stem);
  if (canPairByOrder) {
    remainingTargets.forEach(({ index: targetIndex }, order) => {
      const answer = remainingAnswers[order];
      if (answer) assign(targetIndex, answer.index, 'order');
    });
  }

  return targets.map((target, targetIndex) => {
    const hit = assigned.get(targetIndex);
    if (!hit) {
      const status = planStatusWithoutAnswer(target, skipAnswered);
      return {
        target,
        answer: null,
        strategy: 'none' as MatchStrategy,
        keys: [] as string[],
        values: [] as string[],
        text: '',
        ...status,
      };
    }

    const answer = bank.items[hit.index];
    if (!answer) {
      const status = planStatusWithoutAnswer(target, skipAnswered);
      return { target, answer: null, strategy: 'none', keys: [], values: [], text: '', ...status };
    }

    if (skipAnswered && target.existingAnswer) {
      return {
        target,
        answer,
        strategy: hit.strategy,
        keys: [],
        values: [],
        text: '',
        status: 'skip-filled',
        note: '已有作答，按设置跳过',
      };
    }

    // 匹配到了答案，但页面上没有可写入的控件（只读的批阅视图、编辑器还没挂载等）。
    // 不提前拦下的话计划会标成 ready，执行时才逐题报「没找到编辑器」，看着像回填失败。
    if (!target.fillable) {
      return {
        target,
        answer,
        strategy: hit.strategy,
        keys: [],
        values: [],
        text: '',
        status: 'unsupported',
        note: '页面上没有找到可写入的控件',
      };
    }

    if (target.kind === 'blank') {
      const values = splitBlankValues(answer.answer, target.blanks.length);
      const filled = values.filter(Boolean).length;
      if (filled === 0) {
        return {
          target,
          answer,
          strategy: hit.strategy,
          keys: [],
          values: [],
          text: '',
          status: 'unsupported',
          note: '答案是空文本',
        };
      }
      const note =
        filled < target.blanks.length
          ? `答案只覆盖 ${filled}/${target.blanks.length} 个空`
          : `匹配方式：${hit.strategy}`;
      return {
        target,
        answer,
        strategy: hit.strategy,
        keys: [],
        values,
        text: '',
        status: 'ready',
        note,
      };
    }

    if (target.kind === 'essay') {
      return {
        target,
        answer,
        strategy: hit.strategy,
        keys: [],
        values: [],
        text: answer.answer,
        status: answer.answer ? 'ready' : 'unsupported',
        note: answer.answer ? `匹配方式：${hit.strategy}` : '简答答案为空白',
      };
    }

    const { keys, note } = resolveChoiceKeys(answer.answer, target.options, target.kind);
    if (keys.length === 0) {
      return {
        target,
        answer,
        strategy: hit.strategy,
        keys: [],
        values: [],
        text: '',
        status: 'unsupported',
        note: note || '答案无法换算成选项',
      };
    }
    return {
      target,
      answer,
      strategy: hit.strategy,
      keys,
      values: [],
      text: '',
      status: 'ready',
      note: note || `匹配方式：${hit.strategy}`,
    };
  });
}

export interface PlanSummary {
  readonly total: number;
  readonly ready: number;
  readonly missing: number;
  readonly unsupported: number;
  readonly skipFilled: number;
  readonly byStrategy: Readonly<Record<MatchStrategy, number>>;
}

export function summarizePlans(plans: readonly FillPlan[]): PlanSummary {
  const byStrategy: Record<MatchStrategy, number> = {
    qid: 0,
    number: 0,
    stem: 0,
    order: 0,
    none: 0,
  };
  let ready = 0;
  let missing = 0;
  let unsupported = 0;
  let skipFilled = 0;

  for (const plan of plans) {
    byStrategy[plan.strategy] += 1;
    if (plan.status === 'ready') ready += 1;
    else if (plan.status === 'missing') missing += 1;
    else if (plan.status === 'unsupported') unsupported += 1;
    else skipFilled += 1;
  }

  return { total: plans.length, ready, missing, unsupported, skipFilled, byStrategy };
}
