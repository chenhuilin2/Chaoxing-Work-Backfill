const test = require('node:test');
const assert = require('node:assert/strict');
require('./dom-setup.cjs');
const { parseAnswerText } = require('../.tmp/test/src/answers/parse.js');

test('AI 返回的 JSON 数组：number + answer', () => {
  const bank = parseAnswerText(
    '[{"number":1,"type":"单选","answer":"B"},{"number":2,"type":"多选","answer":"AC"}]',
    { source: 'ai' },
  );
  assert.equal(bank.items.length, 2);
  assert.equal(bank.items[0].number, 1);
  assert.equal(bank.items[0].answer, 'B');
  assert.equal(bank.items[0].kind, 'single');
  assert.equal(bank.items[1].kind, 'multiple');
  assert.equal(bank.items[1].answer, 'AC');
});

test('JSON 里带 ```json 围栏也能解析', () => {
  const bank = parseAnswerText('```json\n[{"number":3,"answer":"对"}]\n```', { source: 'ai' });
  assert.equal(bank.items.length, 1);
  assert.equal(bank.items[0].answer, '对');
});

test('{answers:[...]} 包装形式', () => {
  const bank = parseAnswerText('{"title":"第1章","answers":[{"题号":1,"答案":"C"}]}', { source: 'ai' });
  assert.equal(bank.title, '第1章');
  assert.equal(bank.items[0].number, 1);
  assert.equal(bank.items[0].answer, 'C');
});

test('「题号→答案」映射形式', () => {
  const bank = parseAnswerText('{"1":"B","2":"AC","3":"错"}', { source: 'ai' });
  assert.equal(bank.items.length, 3);
  assert.deepEqual(
    bank.items.map((item) => `${item.number}${item.answer}`),
    ['1B', '2AC', '3错'],
  );
});

test('导出脚本的 TXT：只取「答案汇总」之后，题型分组带题型', () => {
  const txt = [
    '第1章 测试',
    '',
    '一. 单选题（共2题）',
    '',
    '1. 中国共产党成立于哪一年？',
    'A. 1919',
    'B. 1921',
    '',
    '二. 判断题（共1题）',
    '',
    '3. 判断题干？',
    '',
    '========================================',
    '              答案汇总',
    '========================================',
    '',
    '一、单选题',
    '',
    '1. B',
    '解析：1921 年成立。',
    '2. C',
    '',
    '二、判断题',
    '',
    '3. 对',
  ].join('\n');

  const bank = parseAnswerText(txt, { source: 'export.txt' });
  assert.equal(bank.items.length, 3);
  assert.deepEqual(
    bank.items.map((item) => `${item.number}:${item.answer}:${item.kind ?? '-'}`),
    ['1:B:single', '2:C:single', '3:对:judge'],
  );
  assert.equal(bank.items[0].analysis, '1921 年成立。');
});

test('手写清单：1. B / 2、C / 3 B', () => {
  const bank = parseAnswerText('1. B\n2、C\n3 B', { source: 'paste' });
  assert.equal(bank.items.length, 3);
  assert.deepEqual(
    bank.items.map((item) => `${item.number}${item.answer}`),
    ['1B', '2C', '3B'],
  );
});

test('CSV / TSV 行', () => {
  const bank = parseAnswerText('1,B\n2\tAC\n3,对', { source: 'csv' });
  assert.equal(bank.items.length, 3);
  assert.equal(bank.items[1].answer, 'AC');
});

test('整份试卷原文里的题干不会被当成答案', () => {
  const bank = parseAnswerText('1. 以下哪个是正确答案？\n2. 填空题的题干是____。\n3. B', { source: 'paste' });
  assert.deepEqual(
    bank.items.map((item) => item.number),
    [3],
  );
});

test('空内容返回警告而不是抛错', () => {
  const bank = parseAnswerText('   ');
  assert.equal(bank.items.length, 0);
  assert.ok(bank.warnings.length > 0);
});

// 用户实测：从聊天窗口复制会被 markdown 转义成 \[ ... \]，正文里的英文双引号原本是 "
const ESCAPED_ARRAY = String.raw`\[{"number":1,"type":"单选","answer":"B"},{"number":2,"type":"单选","answer":"C"}]`;

test('被 markdown 转义的 JSON 数组照样能解析', () => {
  const bank = parseAnswerText(ESCAPED_ARRAY, { source: 'paste' });
  assert.equal(bank.items.length, 2);
  assert.deepEqual(
    bank.items.map((item) => `${item.number}${item.answer}${item.kind}`),
    ['1Bsingle', '2Csingle'],
  );
});

test('25 条整卷答案（转义形态）一条不丢', () => {
  const body = Array.from({ length: 25 }, (_, index) => {
    const answer = ['B', 'C', 'A'][index % 3];
    return `{"number":${index + 1},"type":"单选","answer":"${answer}"}`;
  }).join(',');
  const bank = parseAnswerText(`\\[${body}]`, { source: 'paste' });
  assert.equal(bank.items.length, 25);
  assert.equal(bank.items[24].number, 25);
  assert.equal(bank.warnings.length, 0);
});

test('整段被 \[ … \] 包住（换行排版）也能解析', () => {
  const body = Array.from({ length: 25 }, (_, index) => {
    const answer = ['B', 'C', 'A'][index % 3];
    return `{"number":${index + 1},"type":"单选","answer":"${answer}"}`;
  }).join(',\n');
  const bank = parseAnswerText(`\\[${body}\n\\]`, { source: 'paste' });
  assert.equal(bank.items.length, 25, bank.warnings.join(' | '));
  assert.equal(bank.items[0].answer, 'B');
  assert.equal(bank.items[24].number, 25);
});

test('数组括号被吃掉、只剩一串 {…},{…} 时补回括号再解析', () => {
  const bank = parseAnswerText(
    '{"number":1,"type":"单选","answer":"B"},{"number":2,"type":"单选","answer":"C"}',
    { source: 'paste' },
  );
  assert.equal(bank.items.length, 2, bank.warnings.join(' | '));
  assert.deepEqual(
    bank.items.map((item) => `${item.number}${item.answer}`),
    ['1B', '2C'],
  );
});

test('套在 ```json 围栏里、前后带说明文字也能解析', () => {
  const text = ['以下是答案：', '```json', '[{"number":1,"answer":"B"}]', '```', '希望有帮助'].join('\n');
  const bank = parseAnswerText(text, { source: 'ai' });
  assert.equal(bank.items.length, 1);
  assert.equal(bank.items[0].answer, 'B');
});

test('全角引号、末尾多余逗号、BOM 都能容错', () => {
  const text = '\uFEFF[{"number":1,"answer":"B"},]'.replace(/"/g, '“');
  const bank = parseAnswerText(text, { source: 'paste' });
  assert.equal(bank.items.length, 1);
  assert.equal(bank.items[0].answer, 'B');
});

test('真正损坏的 JSON 会给出 JSON 解析失败而不是静默空结果', () => {
  const bank = parseAnswerText('[{"number":1,"answer":}]', { source: 'paste' });
  assert.equal(bank.items.length, 0);
  assert.ok(bank.warnings.some((warning) => /JSON 解析失败/u.test(warning)), bank.warnings.join(' | '));
});
