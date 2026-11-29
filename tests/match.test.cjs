const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDocument,
  renderWorkQuestion,
  renderFillQuestion,
  wireChoiceBehavior,
} = require('./dom-setup.cjs');
const { scanQuestions } = require('../.tmp/test/src/extractors/scan.js');
const { buildPlans } = require('../.tmp/test/src/answers/match.js');

function answer(number, text, extra = {}) {
  return {
    number,
    qid: '',
    kind: null,
    answer: text,
    stem: '',
    analysis: '',
    source: 'test',
    ...extra,
  };
}

function bankOf(items) {
  return { title: '', items, warnings: [] };
}

function singleTarget(extra = {}) {
  const document = createDocument(renderWorkQuestion(extra));
  wireChoiceBehavior(document);
  return scanQuestions(document).targets[0];
}

test('题号匹配：单选题答案落到对应字母', () => {
  const target = singleTarget();
  const [plan] = buildPlans([target], bankOf([answer(1, 'B')]));
  assert.equal(plan.strategy, 'number');
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.keys, ['B']);
});

test('多选题：A,C 换算成两个字母并去重排序', () => {
  const target = singleTarget({ multiple: true, qid: '405842150', typeLabel: '多选题', typeName: '多选题', qtype: '1' });
  const [plan] = buildPlans([target], bankOf([answer(1, 'C,A', { kind: 'multiple' })]));
  assert.equal(target.kind, 'multiple');
  assert.deepEqual(plan.keys, ['A', 'C']);
});

test('判断题：对/错按选项文字落到 A/B', () => {
  const target = singleTarget({
    qid: '405842160',
    typeLabel: '判断题',
    typeName: '判断题',
    qtype: '3',
    stem: '中国共产党是中国工人阶级的先锋队。',
    choices: [
      ['A', '正确'],
      ['B', '错误'],
    ],
  });
  const [planTrue] = buildPlans([target], bankOf([answer(1, '对')]));
  assert.deepEqual(planTrue.keys, ['A']);
  const [planFalse] = buildPlans([target], bankOf([answer(1, '错误')]));
  assert.deepEqual(planFalse.keys, ['B']);
});

test('答案写的是选项原文时按文字匹配', () => {
  const target = singleTarget();
  const [plan] = buildPlans([target], bankOf([answer(1, '陈独秀')]));
  assert.deepEqual(plan.keys, ['C']);
  assert.match(plan.note, /选项文字/);
});

test('题号对不上时用题干相似度匹配', () => {
  const target = singleTarget();
  const [plan] = buildPlans(
    [target],
    bankOf([answer(null, 'A', { stem: '在中国共产党历史上，第一个明确提出了“马克思主义中国化”的科学命题和重大任务的是' })]),
  );
  assert.equal(plan.strategy, 'stem');
  assert.deepEqual(plan.keys, ['A']);
});

test('题号与题干都缺、数量一致时按顺序兜底', () => {
  const target = singleTarget();
  const [plan] = buildPlans([target], bankOf([answer(null, 'D')]));
  assert.equal(plan.strategy, 'order');
  assert.deepEqual(plan.keys, ['D']);
});

test('数量不一致时不做顺序兜底，避免错配', () => {
  const target = singleTarget();
  const [plan] = buildPlans([target], bankOf([answer(null, 'D'), answer(null, 'A')]));
  assert.equal(plan.status, 'missing');
  assert.equal(plan.strategy, 'none');
});

test('跳过已有作答', () => {
  const document = createDocument(renderWorkQuestion());
  wireChoiceBehavior(document);
  document.getElementById('answer405842140').value = 'C';
  const target = scanQuestions(document).targets[0];

  const [plan] = buildPlans([target], bankOf([answer(1, 'B')]), { skipAnswered: true });
  assert.equal(plan.status, 'skip-filled');
  const [overwrite] = buildPlans([target], bankOf([answer(1, 'B')]), { skipAnswered: false });
  assert.equal(overwrite.status, 'ready');
});

test('填空题按 ｜ 拆分多空', () => {
  const document = createDocument(renderFillQuestion());
  const target = scanQuestions(document).targets[0];
  const [plan] = buildPlans([target], bankOf([answer(37, '静态链表｜游标')]));
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.values, ['静态链表', '游标']);
});

test('填空题答案只覆盖一个空时给出提示', () => {
  const document = createDocument(renderFillQuestion());
  const target = scanQuestions(document).targets[0];
  const [plan] = buildPlans([target], bankOf([answer(37, '静态链表')]));
  assert.deepEqual(plan.values, ['静态链表', '']);
  assert.match(plan.note, /1\/2/);
});

test('答案无法换算成选项时标为不可填，不猜', () => {
  const target = singleTarget();
  const [plan] = buildPlans([target], bankOf([answer(1, '这段话和选项都没关系')]));
  assert.equal(plan.status, 'unsupported');
  assert.equal(plan.keys.length, 0);
});
