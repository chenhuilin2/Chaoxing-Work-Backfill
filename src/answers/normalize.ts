import type { ChoiceOption, QuestionKind } from '../domain/types';
import { normalizeInlineWhitespace } from '../utils/text';
import { findOptionByText } from '../extractors/options';

const TRUE_PATTERN = /^(?:正确|对|是|真|TRUE|T|√|✓|YES|Y)$/u;
const FALSE_PATTERN = /^(?:错误|错|否|假|FALSE|F|×|✕|X|NO|N)$/u;
const TRUE_TEXT = /(?:正确|对|是|真|√|✓|true)/iu;
const FALSE_TEXT = /(?:错误|错|否|假|×|✕|false)/iu;

/**
 * 去掉「正确答案：」「答案：」等标签。
 *
 * 注意这里**不剥**「A、」前缀：答案 `A、C` 的前缀是答案本身，剥掉就只剩 C 了。
 * 只有「A. 毛泽东」这种「字母 + 分隔符 + 汉字」才算选项前缀，在 lettersOf /
 * resolveChoiceKeys 里按需处理。
 */
export function cleanAnswer(raw: string): string {
  return normalizeInlineWhitespace(raw)
    .replace(/^(?:正确答案|参考答案|标准答案|答案|我的答案|你的答案|学生答案)\s*[:：]?\s*/u, '')
    .replace(/^[A-H]\s*[.．:：)）]\s*(?=[\u4e00-\u9fa5])/u, '')
    .trim();
}

/** 纯字母答案：AC / A,C / A、C / ABC */
export function lettersOf(raw: string): string[] {
  const cleaned = cleanAnswer(raw).toUpperCase();
  if (/^[A-H]{1,8}$/u.test(cleaned)) return Array.from(new Set(cleaned.split(''))).sort();
  const compact = cleaned.replace(/[\s,，、;；/|]+/gu, '');
  if (/^[A-H]{1,8}$/u.test(compact)) return Array.from(new Set(compact.split(''))).sort();
  return [];
}

export function isTrueAnswer(raw: string): boolean {
  return TRUE_PATTERN.test(cleanAnswer(raw).toUpperCase());
}

export function isFalseAnswer(raw: string): boolean {
  return FALSE_PATTERN.test(cleanAnswer(raw).toUpperCase());
}

/**
 * 把答案文本换算成要点击的选项字母。
 *
 * 兼容四种写法：
 * 1. 字母：`B`、`A,C`
 * 2. 判断题措辞：`对` / `正确` / `√` / `错` / `×`
 * 3. 选项原文：`毛泽东`（AI 与题库导出都可能给文字）
 * 4. 句子里带答案：`答案是B`
 *
 * 判断题没有「正确/错误」选项文字时，按学习通惯例 A=正确、B=错误。
 */
export function resolveChoiceKeys(
  raw: string,
  options: readonly ChoiceOption[],
  kind: QuestionKind,
): { keys: string[]; note: string } {
  const cleaned = cleanAnswer(raw);
  if (!cleaned) return { keys: [], note: '答案为空' };

  if (kind === 'judge' || isTrueAnswer(cleaned) || isFalseAnswer(cleaned)) {
    const truth = isTrueAnswer(cleaned);
    const falsity = isFalseAnswer(cleaned);
    if (truth || falsity) {
      const pattern = truth ? TRUE_TEXT : FALSE_TEXT;
      const matched = options.find((option) => pattern.test(option.text));
      if (matched) return { keys: [matched.key], note: `判断题按选项文字匹配「${matched.text}」` };
      const fallback = truth ? options[0] : options[1];
      if (fallback) return { keys: [fallback.key], note: '判断题按 A=正确 / B=错误 换算' };
    }
  }

  const letters = lettersOf(cleaned);
  if (letters.length > 0) {
    const available = new Set(options.map((option) => option.key));
    const valid = letters.filter((letter) => available.has(letter));
    if (valid.length > 0) {
      if (kind === 'multiple') return { keys: valid, note: '' };
      const note = valid.length > 1 ? `单选却给了 ${valid.join('')}，按第一个字母处理` : '';
      return { keys: valid.slice(0, 1), note };
    }
  }

  // 答案里夹着字母（「答案是B」「选 C」）
  const inline = cleaned.match(/(?:答案|选|正确的是|应选)\s*[:：]?\s*([A-H](?:\s*[,，、]?\s*[A-H])*)/iu);
  if (inline?.[1]) {
    const inlineLetters = lettersOf(inline[1]);
    if (inlineLetters.length > 0) {
      return {
        keys: kind === 'multiple' ? inlineLetters : inlineLetters.slice(0, 1),
        note: '从句子中提取字母',
      };
    }
  }

  // 选项原文匹配
  const matched = findOptionByText(options, cleaned);
  if (matched) return { keys: [matched.key], note: `按选项文字匹配「${matched.text}」` };
  return { keys: [], note: `无法换算为选项：${cleaned.slice(0, 20)}` };
}

/** 多空答案拆分：支持 ｜ / | / ； / ; / 换行 分隔 */
export function splitBlankValues(raw: string, expectedCount: number): string[] {
  const cleaned = cleanAnswer(raw);
  if (!cleaned) return [];
  if (expectedCount <= 1) return [cleaned];

  const parts = cleaned
    .split(/\s*[｜|；;\n]+\s*/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === expectedCount) return parts;
  if (parts.length === 1) {
    const single = parts[0] ?? '';
    return [single, ...Array.from({ length: Math.max(0, expectedCount - 1) }, () => '')];
  }
  return parts.slice(0, expectedCount);
}
