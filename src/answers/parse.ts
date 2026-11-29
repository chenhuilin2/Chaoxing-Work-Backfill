import type { AnswerBank, AnswerItem, QuestionKind } from '../domain/types';
import { normalizeInlineWhitespace } from '../utils/text';
import { detectKindFromText } from '../extractors/kind';
import { cleanAnswer } from './normalize';

const ANSWER_HEADER = /(?:答案(?:汇总|汇总表)?|参考答案|标准答案)\s*[:：]?\s*$/u;
const SECTION_LINE = /^\s*[一二三四五六七八九十]+\s*[、.．]\s*(.{0,20}?)(?:（共\s*\d+\s*题[^）]*）)?\s*$/u;
const PAIR_LINE = /^\s*(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[.、．:：)）]\s*(.+?)\s*$/u;
const SPACE_PAIR_LINE = /^\s*(\d{1,3})\s+([A-H](?:\s*[,，、/]?\s*[A-H])*)\s*$/u;
const CSV_LINE = /^\s*(\d{1,3})\s*[,\t]\s*(.+?)\s*$/u;
const ANALYSIS_SPLIT = /\s*(?:解析|分析|答案解析|考点)\s*[:：]/u;

const MAX_SHORT_ANSWER_LENGTH = 40;

/**
 * 判断「这行其实是题干」。
 *
 * 用户可能直接粘贴整份试卷 TXT（前面是题干和选项）。题号 + 问号、或带括号空位、
 * 或长到不像答案的，都不该被当成答案收进去——否则回填会把题干写进输入框。
 */
function looksLikeStem(text: string): boolean {
  if (/[？?]\s*$/u.test(text)) return true;
  if (/(?:_{2,}|（\s*）|\(\s*\))/u.test(text)) return true;
  return text.length > MAX_SHORT_ANSWER_LENGTH * 2;
}

function pushItem(
  items: AnswerItem[],
  number: number,
  answer: string,
  source: string,
  kind: QuestionKind | null,
  analysis = '',
  stem = '',
): void {
  const cleaned = cleanAnswer(answer)
    .replace(/\s*(?:解析|分析|答案解析|考点)\s*[:：].*$/u, '')
    .replace(/^[（(]\s*[)）]\s*/u, '')
    .trim();
  if (!cleaned) return;
  if (looksLikeStem(cleaned)) return;
  items.push({
    number,
    qid: '',
    kind,
    answer: cleaned,
    stem,
    analysis: normalizeInlineWhitespace(analysis),
    source,
  });
}

/** `1. B 解析：xxx` → { answer: 'B', analysis: 'xxx' } */
function splitAnalysis(line: string): { answer: string; analysis: string } {
  const matched = line.split(ANALYSIS_SPLIT);
  if (matched.length >= 2) {
    return { answer: matched[0] ?? '', analysis: matched.slice(1).join(' ') };
  }
  return { answer: line, analysis: '' };
}

/** 纯文本 / 导出 TXT：逐行读「题号 + 答案」，支持分组标题提供题型 */
function parsePlainText(text: string, source: string): AnswerBank {
  const items: AnswerItem[] = [];
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/u);

  // 有「答案汇总」分隔时只解析其后部分：前面是题干与选项，混进来会污染答案
  let startIndex = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (ANSWER_HEADER.test(lines[index] ?? '')) {
      startIndex = index + 1;
      break;
    }
  }

  let currentKind: QuestionKind | null = null;
  let header = '';
  for (let index = startIndex; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? '';
    const line = normalizeInlineWhitespace(rawLine.replace(/^=+$/u, ''));
    if (!line) continue;

    const section = line.match(SECTION_LINE);
    if (section && !PAIR_LINE.test(line)) {
      const sectionText = section[1] ?? '';
      const kind = detectKindFromText(sectionText);
      if (kind) {
        currentKind = kind;
        continue;
      }
      if (!header) header = sectionText;
    }

    // 解析单独占一行时挂到上一题上（导出的 TXT 就是这种排版）
    const analysisLine = line.match(/^(?:解析|分析|答案解析|考点)\s*[:：]\s*(.+)$/u);
    if (analysisLine) {
      const lastIndex = items.length - 1;
      const last = items[lastIndex];
      if (last && !last.analysis) {
        items[lastIndex] = { ...last, analysis: normalizeInlineWhitespace(analysisLine[1] ?? '') };
      }
      continue;
    }

    const pair = line.match(PAIR_LINE);
    if (pair?.[1] && pair[2]) {
      const number = Number.parseInt(pair[1], 10);
      const { answer, analysis } = splitAnalysis(pair[2]);
      pushItem(items, number, answer, source, currentKind, analysis);
      continue;
    }

    const spacePair = line.match(SPACE_PAIR_LINE);
    if (spacePair?.[1] && spacePair[2]) {
      pushItem(items, Number.parseInt(spacePair[1], 10), spacePair[2], source, currentKind);
      continue;
    }

    const csv = line.match(CSV_LINE);
    if (csv?.[1] && csv[2]) {
      pushItem(items, Number.parseInt(csv[1], 10), csv[2], source, currentKind);
      continue;
    }

    // 一行塞多道：「1.B 2.C 3.A」
    const inline = Array.from(line.matchAll(/(\d{1,3})\s*[.、．:：]\s*([A-H](?:\s*[,，、/]?\s*[A-H])*)/gu));
    if (inline.length >= 2) {
      for (const match of inline) {
        if (match[2]) pushItem(items, Number.parseInt(match[1] ?? '0', 10), match[2], source, currentKind);
      }
      continue;
    }

    if (line.length <= MAX_SHORT_ANSWER_LENGTH && !/[。？?]$/u.test(line)) {
      warnings.push(`未识别为答案：${line.slice(0, 30)}`);
    }
  }

  return { title: header, items, warnings };
}

interface LooseRecord {
  [key: string]: unknown;
}

function pick(record: LooseRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key];
  }
  return undefined;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const matched = value.match(/\d{1,3}/u);
    if (matched) return Number.parseInt(matched[0], 10);
  }
  return null;
}

function toAnswerText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((item) => toAnswerText(item)).filter(Boolean).join('｜');
  if (value && typeof value === 'object') {
    const record = value as LooseRecord;
    const inner = pick(record, ['answer', '答案', 'text', 'value', 'content']);
    if (inner !== undefined) return toAnswerText(inner);
  }
  return '';
}

function itemFromRecord(record: LooseRecord, source: string): AnswerItem | null {
  const answerRaw = pick(record, ['answer', '答案', 'correctAnswer', 'correct', 'value', 'result']);
  const answer = toAnswerText(answerRaw);
  if (!answer) return null;

  const typeRaw = pick(record, ['type', '题型', 'kind', 'questionType', 'question_type']);
  const kind =
    typeof typeRaw === 'string'
      ? detectKindFromText(typeRaw)
      : typeof typeRaw === 'number'
        ? detectKindFromText(String(typeRaw))
        : null;

  return {
    number: toNumber(pick(record, ['number', 'num', 'index', '题号', 'no', 'questionNumber', 'question_num'])),
    qid: String(pick(record, ['qid', 'questionId', 'question_id', 'id']) ?? '').match(/\d{4,}/u)?.[0] ?? '',
    kind,
    answer,
    stem: normalizeInlineWhitespace(String(pick(record, ['stem', '题干', 'question', 'title']) ?? '')),
    analysis: normalizeInlineWhitespace(String(pick(record, ['analysis', '解析', 'explain']) ?? '')),
    source,
  };
}

function parseJsonBank(parsed: unknown, source: string, warnings: string[]): AnswerBank {
  const items: AnswerItem[] = [];
  let title = '';

  const consumeList = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const item = itemFromRecord(entry as LooseRecord, source);
      if (item) items.push(item);
      else warnings.push('跳过缺少 answer 字段的条目');
    }
  };

  const consumeMap = (record: LooseRecord): boolean => {
    let used = false;
    for (const [key, value] of Object.entries(record)) {
      const number = toNumber(key);
      if (number === null) continue;
      const answer = toAnswerText(value);
      if (!answer) continue;
      items.push({ number, qid: '', kind: null, answer, stem: '', analysis: '', source });
      used = true;
    }
    return used;
  };

  if (Array.isArray(parsed)) {
    consumeList(parsed);
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as LooseRecord;
    title = String(pick(record, ['title', 'name', '试卷名']) ?? '');
    const list = pick(record, ['answers', 'items', 'questions', 'data', 'results']);
    if (Array.isArray(list)) consumeList(list);
    else if (list && typeof list === 'object') {
      if (!consumeMap(list as LooseRecord)) consumeList([list]);
    } else if (!consumeMap(record)) {
      warnings.push('JSON 里没有找到 answers 数组或「题号→答案」映射');
    }
  }

  return { title, items, warnings };
}

/**
 * 把「看起来像 JSON、但被各种壳包着」的文本还原成可直接 JSON.parse 的样子。
 *
 * 真实来源五花八门，都实测踩过：
 * - 从聊天窗口复制会被 markdown 转义成 `\[ ... \]`（用户遇到的正是这种，
 *   注意这两个反斜杠括号本身就是 JSON 的数组括号，去掉反斜杠即可，不能连括号一起删）；
 * - 套在 ```json 围栏里，或围栏前后还带一句「以下是答案」；
 * - 带 BOM / 零宽字符；
 * - 全角引号 “ ”、对象末尾多余的逗号。
 *
 * 只做「安全的还原」：不猜字段、不改中文内容，解析失败就老实报错。
 */
function unwrapJsonCandidate(text: string): string {
  let out = text
    .replace(/^\uFEFF/u, '')
    .replace(/[\u200B-\u200D\u2060]/gu, '')
    .trim();
  out = out.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '').trim();
  // \[ \] \{ \} 一律还原成真实括号：`\[{"number":1},…\]` 还原后就是合法数组
  return out.replace(/\\([\[\]{}])/gu, '$1').trim();
}

/** 截出最外层的一对 [] 或 {}：应对「以下是答案：… 希望有帮助」这类前后夹话 */
function sliceOutermostJson(text: string): string | null {
  const pairs: [string, string][] = [
    ['[', ']'],
    ['{', '}'],
  ];
  for (const [open, close] of pairs) {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start !== -1 && end > start) return text.slice(start, end + 1);
  }
  return null;
}

function straightenQuotes(text: string): string {
  return text.replace(/[“”]/gu, '"');
}

function stripTrailingCommas(text: string): string {
  return text.replace(/,\s*([}\]])/gu, '$1');
}

interface JsonAttempt {
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: string;
}

function tryParseJson(candidate: string): JsonAttempt {
  const variants = new Set<string>();
  const add = (text: string | null): void => {
    if (!text) return;
    variants.add(text);
    variants.add(straightenQuotes(text));
    variants.add(stripTrailingCommas(text));
    variants.add(stripTrailingCommas(straightenQuotes(text)));
  };

  add(candidate);
  const sliced = sliceOutermostJson(candidate);
  add(sliced);
  // 外层 [] 丢了、只剩一串 `{…},{…}`（转义括号被整对删掉的旧文本就是这种）：
  // 补回数组括号再试，否则 JSON.parse 会在第一个对象之后就报「多余的字符」
  if (sliced && sliced.startsWith('{') && /\}\s*,\s*\{/u.test(sliced)) add(`[${sliced}]`);

  let lastError = '';
  for (const text of variants) {
    try {
      return { ok: true, value: JSON.parse(text) as unknown };
    } catch (error) {
      lastError = (error as Error).message;
    }
  }
  return { ok: false, error: lastError };
}

export interface ParseOptions {
  readonly source?: string;
}

/**
 * 解析答案文本。支持：
 * - AI 返回的 JSON（数组 / {answers:[...]} / {"1":"B"}）
 * - 导出脚本生成的 TXT（「答案汇总」之后是 `1. B`）
 * - 手写清单（`1. B`、`1、B`、`1 B`、CSV/TSV）
 */
export function parseAnswerText(text: string, options: ParseOptions = {}): AnswerBank {
  const source = options.source ?? 'text';
  const trimmed = text.trim();
  const warnings: string[] = [];
  if (!trimmed) return { title: '', items: [], warnings: ['内容为空'] };

  const candidate = unwrapJsonCandidate(trimmed);

  // 只要文本里有 JSON 结构就试一次（AI 常先写一句「以下是答案：」再给数组）；
  // 但如果开头根本不是 JSON，解析失败不报错，直接交给下面的纯文本解析
  const leadingJson = candidate.startsWith('{') || candidate.startsWith('[');
  if (leadingJson || /[[{]/.test(candidate)) {
    const attempt = tryParseJson(candidate);
    if (attempt.ok) {
      const bank = parseJsonBank(attempt.value, source, warnings);
      if (bank.items.length > 0) return bank;
      warnings.push('JSON 解析成功但没有可用答案，按文本再试一次');
    } else if (leadingJson) {
      warnings.push(`JSON 解析失败：${attempt.error ?? '格式不正确'}`);
    }
  }

  const plain = parsePlainText(candidate, source);
  return { title: plain.title, items: plain.items, warnings: [...warnings, ...plain.warnings] };
}
