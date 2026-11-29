import type { QuestionTarget } from '../domain/types';
import { QUESTION_KIND_LABELS } from '../domain/types';

export interface PromptQuestion {
  readonly number: number | null;
  readonly type: string;
  readonly stem: string;
  readonly options: readonly { key: string; text: string }[];
}

export const OUTPUT_CONTRACT = [
  '只输出一个 JSON 数组，不要输出任何解释、Markdown 代码块或多余文字。',
  '数组每一项形如：{"number": 1, "type": "单选", "answer": "B"}',
  'number 必须与题目编号一致；type 取「单选/多选/判断/填空/简答」。',
  '单选题 answer 写一个字母，如 "B"。',
  '多选题 answer 写连写字母，如 "AC"。',
  '判断题 answer 写「对」或「错」。',
  '填空题按空的顺序作答，多个空用「｜」分隔，如 "静态链表｜游标"。',
  '简答题给出可直接提交的答案要点，不要用 Markdown。',
  '无法确定答案时该题 answer 留空字符串，不要编造。',
].join('\n');

export function toPromptQuestion(target: QuestionTarget): PromptQuestion {
  return {
    number: target.number,
    type: QUESTION_KIND_LABELS[target.kind],
    stem: target.stem,
    options: target.options.map((option) => ({ key: option.key, text: option.text })),
  };
}

/** 把页面题目整理成「发给模型」的纯文本题目清单 */
export function formatQuestionsForPrompt(targets: readonly QuestionTarget[]): string {
  return targets
    .map((target) => {
      const lines: string[] = [];
      const number = target.number === null ? '?' : String(target.number);
      lines.push(`${number}. [${QUESTION_KIND_LABELS[target.kind]}] ${target.stem}`);
      for (const option of target.options) {
        lines.push(`${option.key}. ${option.text}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

export function buildAiPrompt(targets: readonly QuestionTarget[]): string {
  return [
    '你是一名严谨的课程答题助手。下面是一份学习通课程测验的题目，请作答。',
    '',
    '【输出要求】',
    OUTPUT_CONTRACT,
    '',
    '【题目】',
    formatQuestionsForPrompt(targets),
  ].join('\n');
}

/** 以「复制到剪贴板」方式喂给任意网页版大模型时用的提示词（含题量与提醒） */
export function buildClipboardPrompt(targets: readonly QuestionTarget[]): string {
  return [
    buildAiPrompt(targets),
    '',
    `共 ${targets.length} 道题，请确保 JSON 数组长度也是 ${targets.length}。`,
  ].join('\n');
}

/** AI 直连按批发送，避免单次请求过长导致截断 */
export function chunkTargets(targets: readonly QuestionTarget[], size: number): QuestionTarget[][] {
  const batchSize = Math.max(1, Math.floor(size));
  const chunks: QuestionTarget[][] = [];
  for (let index = 0; index < targets.length; index += batchSize) {
    chunks.push(targets.slice(index, index + batchSize));
  }
  return chunks;
}
