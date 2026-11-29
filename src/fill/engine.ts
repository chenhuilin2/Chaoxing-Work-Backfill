import type { FillPlan, FillResult } from '../domain/types';
import { jitterDelay, sleep } from '../utils/async';
import { applyChoice } from './choice';
import { scrollIntoViewSafe } from './dom-actions';
import { applyBlank, applyEssay } from './text';

export interface EngineOptions {
  readonly delayMs: number;
  readonly dryRun: boolean;
  readonly shouldStop: () => boolean;
  readonly onProgress?: (done: number, total: number, plan: FillPlan, result: FillResult) => void;
}

export interface EngineSummary {
  readonly results: readonly FillResult[];
  readonly filled: number;
  readonly failed: number;
  readonly stopped: boolean;
}

function baseResult(plan: FillPlan): FillResult {
  return {
    targetId: plan.target.id,
    qid: plan.target.qid,
    number: plan.target.number,
    ok: false,
    expected: '',
    actual: plan.target.existingAnswer,
    message: '',
  };
}

/**
 * 逐题执行回填计划。
 *
 * 节奏上每题之间插入拟人延时（默认 1.2s 上下浮动），既让页面自己的异步保存跟上，
 * 也避免高频点击触发平台的风控。任何一题失败都不中断整卷，结果逐条回传给面板，
 * 用户能看到「哪些题没填对」，而不是只得到一句「执行完毕」。
 */
export async function runPlans(
  plans: readonly FillPlan[],
  options: EngineOptions,
): Promise<EngineSummary> {
  const actionable = plans.filter((plan) => plan.status === 'ready');
  const results: FillResult[] = [];
  let filled = 0;
  let failed = 0;
  let stopped = false;

  for (let index = 0; index < actionable.length; index += 1) {
    const plan = actionable[index];
    if (!plan) continue;
    if (options.shouldStop()) {
      stopped = true;
      break;
    }

    if (index > 0) {
      await sleep(jitterDelay(options.delayMs));
      if (options.shouldStop()) {
        stopped = true;
        break;
      }
    }

    const expectText =
      plan.target.kind === 'blank'
        ? plan.values.filter(Boolean).join('｜')
        : plan.target.kind === 'essay'
          ? plan.text
          : plan.keys.join('');

    if (options.dryRun) {
      const result: FillResult = {
        ...baseResult(plan),
        ok: true,
        expected: expectText,
        actual: plan.target.existingAnswer,
        message: '预览模式，未写入页面',
      };
      results.push(result);
      filled += 1;
      options.onProgress?.(index + 1, actionable.length, plan, result);
      continue;
    }

    scrollIntoViewSafe(plan.target.container);

    let applied: { ok: boolean; actual: string; message: string };
    try {
      if (plan.target.kind === 'blank') {
        applied = applyBlank(plan.target, plan.values);
      } else if (plan.target.kind === 'essay') {
        applied = applyEssay(plan.target, plan.text);
      } else {
        applied = applyChoice(plan.target, plan.keys);
      }
    } catch (error) {
      applied = { ok: false, actual: '', message: (error as Error).message };
    }

    const result: FillResult = {
      ...baseResult(plan),
      ok: applied.ok,
      expected: expectText,
      actual: applied.actual,
      message: applied.message,
    };
    results.push(result);
    if (applied.ok) filled += 1;
    else failed += 1;
    options.onProgress?.(index + 1, actionable.length, plan, result);
  }

  return { results, filled, failed, stopped };
}
