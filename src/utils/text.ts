export function normalizeWhitespace(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/[\t\r\f ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeInlineWhitespace(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * 题干归一化：只保留文字与数字，抹平空格、标点、全半角差异。
 *
 * 匹配题库时两边分别来自「页面（可能被字体混淆、含 HTML 残留）」与「用户题库文本」，
 * 只要保留语义字符，标点差异不应影响命中。
 */
export function normalizeStem(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/【[^】]{0,12}】/gu, ' ')
    .replace(/[(（]\s*(?:单选题|多选题|判断题|填空题|简答题|单项选择题|多项选择题)[^)）]*[)）]/gu, ' ')
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{L}\p{N}]/gu, '');
}

/** 答案归一化：去掉「正确答案：」等标签，保留字母/中文/数字，统一大写 */
export function normalizeAnswerText(value: string): string {
  return normalizeInlineWhitespace(value)
    .replace(/^(?:正确答案|参考答案|标准答案|答案|我的答案|你的答案|学生答案)\s*[:：]?\s*/u, '')
    .replace(/[，、,;；\s]+/gu, '')
    .toUpperCase();
}

export function sanitizeFilename(value: string, fallback = '学习通答案'): string {
  const sanitized = normalizeInlineWhitespace(value)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  return sanitized || fallback;
}

export function humanizeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return typeof error === 'string' ? error : '发生未知错误';
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}
