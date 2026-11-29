import type { FillPlan } from '../domain/types';
import { QUESTION_KIND_LABELS } from '../domain/types';

export interface ExportedAnswer {
  readonly number: number | null;
  readonly type: string;
  readonly answer: string;
}

export interface AnswerExport {
  readonly title: string;
  readonly answers: ExportedAnswer[];
}

/** 判断题在文档约定的格式里写「对 / 错」，而不是选项字母 */
const TRUE_TEXT = /(?:正确|对|是|√|true|t)/iu;

/**
 * 一道计划对应的答案文本。
 *
 * 与页面上「答案」列展示的规则保持一致，但判断题导出「对/错」：
 * 这是 README 里约定的 JSON 格式，导回去能被自己的解析器重新识别。
 */
export function planAnswerText(plan: FillPlan): string {
  const { target } = plan;
  if (target.kind === 'blank') return plan.values.filter(Boolean).join('｜');
  if (target.kind === 'essay') return plan.text.trim();
  if (target.kind === 'judge') {
    const key = plan.keys[0];
    if (!key) return '';
    const option = target.options.find((item) => item.key === key);
    if (option) return TRUE_TEXT.test(option.text) ? '对' : '错';
    // 没有选项文字时只能按平台惯例：A=正确 / B=错误
    return key === 'A' ? '对' : '错';
  }
  return plan.keys.join('');
}

/**
 * 把当前计划整理成可再次导入的 JSON。
 *
 * 只导出「真的有答案」的题目：缺答案的题导出去只会让下次导入时多一堆空行。
 * 返回 null 表示当前没有任何可导出的内容，调用方据此提示用户。
 */
export function buildAnswerExport(plans: readonly FillPlan[], title: string): AnswerExport | null {
  const answers: ExportedAnswer[] = [];
  for (const plan of plans) {
    const answer = planAnswerText(plan).trim();
    if (!answer) continue;
    answers.push({
      number: plan.target.number,
      type: QUESTION_KIND_LABELS[plan.target.kind],
      answer,
    });
  }
  if (answers.length === 0) return null;

  // 题号未知的排在最后，保持页面顺序稳定
  answers.sort((left, right) => (left.number ?? Number.MAX_SAFE_INTEGER) - (right.number ?? Number.MAX_SAFE_INTEGER));
  return { title: title.trim(), answers };
}

/** 导出文件的内容：带 title 与 answers，正好是解析器认的 `{ title, answers: [] }` 形状 */
export function serializeAnswerExport(data: AnswerExport): string {
  return JSON.stringify(data, null, 2);
}

/** 文件名里不能出现的字符统一换成下划线，避免下载失败 */
export function exportFileName(title: string): string {
  const safe = title.replace(/[\\/:*?"<>|\s]+/gu, '_').replace(/^_+|_+$/gu, '');
  return `学习通答案-${safe || '未命名'}.json`;
}
