const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildAnswerExport,
  exportFileName,
  planAnswerText,
  serializeAnswerExport,
} = require('../.tmp/test/src/answers/export.js');
const { parseAnswerText } = require('../.tmp/test/src/answers/parse.js');

function plan(kind, options, extra = {}) {
  return {
    target: {
      id: `q-${extra.number}`,
      qid: '',
      number: extra.number ?? null,
      kind,
      kindLabel: kind,
      stem: '',
      stemKey: '',
      options: options.map((text, index) => ({ key: ['A', 'B', 'C', 'D'][index], text, element: {} })),
      blanks: [],
      essay: null,
      existingAnswer: '',
      fillable: true,
    },
    answer: null,
    strategy: 'number',
    status: extra.status ?? 'ready',
    keys: extra.keys ?? [],
    values: extra.values ?? [],
    text: extra.text ?? '',
    note: '',
  };
}

test('选择题导出连写字母，多选保持顺序', () => {
  assert.equal(planAnswerText(plan('single', ['甲', '乙'], { keys: ['B'] })), 'B');
  assert.equal(planAnswerText(plan('multiple', ['甲', '乙', '丙'], { keys: ['A', 'C'] })), 'AC');
});

test('判断题按选项文字导出「对 / 错」，而不是字母', () => {
  assert.equal(planAnswerText(plan('judge', ['正确', '错误'], { keys: ['A'] })), '对');
  assert.equal(planAnswerText(plan('judge', ['正确', '错误'], { keys: ['B'] })), '错');
  // 选项文字不规范时退回平台惯例 A=对 / B=错
  assert.equal(planAnswerText(plan('judge', ['√', '×'], { keys: ['B'] })), '错');
});

test('填空题按空顺序用「｜」连接，简答题取正文', () => {
  assert.equal(planAnswerText(plan('blank', [], { values: ['静态链表', '游标'] })), '静态链表｜游标');
  assert.equal(planAnswerText(plan('essay', [], { text: '  栈后进先出。  ' })), '栈后进先出。');
});

test('没有答案的题不导出；全部为空时返回 null', () => {
  const data = buildAnswerExport(
    [plan('single', ['甲', '乙'], { number: 1, keys: ['A'] }), plan('single', ['甲', '乙'], { number: 2 })],
    '作业7',
  );
  assert.equal(data.answers.length, 1);
  assert.equal(data.answers[0].number, 1);
  assert.equal(buildAnswerExport([plan('single', ['甲'], { number: 1 })], '空卷'), null);
});

test('按题号排序，题号未知的排最后', () => {
  const data = buildAnswerExport(
    [
      plan('single', ['甲', '乙'], { number: 10, keys: ['A'] }),
      plan('single', ['甲', '乙'], { number: null, keys: ['B'] }),
      plan('single', ['甲', '乙'], { number: 2, keys: ['A'] }),
    ],
    '排序',
  );
  assert.deepEqual(
    data.answers.map((item) => item.number),
    [2, 10, null],
  );
});

test('导出的 JSON 可以再被解析器读回来（往返一致）', () => {
  const data = buildAnswerExport(
    [
      plan('single', ['甲', '乙'], { number: 1, keys: ['B'] }),
      plan('multiple', ['甲', '乙', '丙'], { number: 2, keys: ['A', 'C'] }),
      plan('judge', ['正确', '错误'], { number: 3, keys: ['A'] }),
      plan('blank', [], { number: 4, values: ['静态链表', '游标'] }),
      plan('essay', [], { number: 5, text: '要点一；要点二。' }),
    ],
    '作业7.无线网络安全',
  );

  const text = serializeAnswerExport(data);
  assert.match(text, /"answers"/u);

  const bank = parseAnswerText(text, { source: 'export' });
  assert.equal(bank.title, '作业7.无线网络安全');
  assert.deepEqual(
    bank.items.map((item) => `${item.number}${item.answer}`),
    ['1B', '2AC', '3对', '4静态链表｜游标', '5要点一；要点二。'],
  );
  assert.deepEqual(
    bank.items.map((item) => item.kind),
    ['single', 'multiple', 'judge', 'blank', 'essay'],
  );
});

test('文件名去掉非法字符，空标题有兜底', () => {
  assert.equal(exportFileName('作业7.无线网络安全'), '学习通答案-作业7.无线网络安全.json');
  assert.equal(exportFileName('a/b:c*d?'), '学习通答案-a_b_c_d.json');
  assert.equal(exportFileName('   '), '学习通答案-未命名.json');
});
