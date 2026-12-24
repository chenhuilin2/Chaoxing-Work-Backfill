const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDocument,
  renderWorkQuestion,
  renderFillQuestion,
  renderEssayQuestion,
  renderLabQuestion,
  installUEditorMock,
  attachIframeBody,
  wireChoiceBehavior,
  installSaveRecorder,
} = require('./dom-setup.cjs');
const { scanQuestions } = require('../.tmp/test/src/extractors/scan.js');
const { applyChoice, readSelectedKeys } = require('../.tmp/test/src/fill/choice.js');
const { applyBlank, applyEssay } = require('../.tmp/test/src/fill/text.js');
const { runPlans } = require('../.tmp/test/src/fill/engine.js');
const { savePageWork } = require('../.tmp/test/src/fill/dom-actions.js');

function setupSingle() {
  const document = createDocument(renderWorkQuestion());
  wireChoiceBehavior(document);
  return scanQuestions(document).targets[0];
}

function setupMultiple() {
  const document = createDocument(
    renderWorkQuestion({ qid: '405842150', typeLabel: '多选题', typeName: '多选题', qtype: '1', multiple: true }),
  );
  wireChoiceBehavior(document);
  return scanQuestions(document).targets[0];
}

test('单选回填：点击选项后隐藏域与选中状态都正确', () => {
  const target = setupSingle();
  const result = applyChoice(target, ['B']);
  assert.equal(result.ok, true);
  assert.equal(result.actual, 'B');
  assert.equal(document.getElementById('answer405842140').value, 'B');
  assert.equal(readSelectedKeys(target), 'B');
});

test('单选重复回填同一项不会把已选项点掉', () => {
  const target = setupSingle();
  applyChoice(target, ['B']);
  const second = applyChoice(target, ['B']);
  assert.equal(second.ok, true);
  assert.equal(readSelectedKeys(target), 'B');
});

test('单选换项时旧选项被取消', () => {
  const target = setupSingle();
  applyChoice(target, ['B']);
  applyChoice(target, ['D']);
  assert.equal(readSelectedKeys(target), 'D');
  assert.equal(document.getElementById('answer405842140').value, 'D');
});

test('多选回填：勾选目标项，非目标项保持未选', () => {
  const target = setupMultiple();
  const result = applyChoice(target, ['A', 'C']);
  assert.equal(result.ok, true);
  assert.equal(readSelectedKeys(target), 'AC');
});

test('多选二次回填会取消多余项', () => {
  const target = setupMultiple();
  applyChoice(target, ['A', 'C']);
  const second = applyChoice(target, ['A']);
  assert.equal(second.ok, true);
  assert.equal(readSelectedKeys(target), 'A');
});

test('页面没有点击行为时走隐藏域兜底并在结果里说明', () => {
  const document = createDocument(renderWorkQuestion({ withHandler: false }));
  const target = scanQuestions(document).targets[0];
  // 该页会被判为「不可交互」，这里强制验证兜底路径本身仍然生效
  const result = applyChoice(target, ['C']);
  assert.equal(result.ok, true);
  assert.equal(document.getElementById('answer405842140').value, 'C');
  assert.match(result.message, /隐藏域兜底/);
});

test('填空回填：写入每个空并触发各自的保存', () => {
  const document = createDocument(renderFillQuestion());
  const calls = installSaveRecorder();
  const target = scanQuestions(document).targets[0];

  const result = applyBlank(target, ['静态链表', '游标']);
  assert.equal(result.ok, true, result.message);
  assert.equal(document.getElementById('answerEditor8887247431').value, '静态链表');
  assert.equal(document.getElementById('answerEditor8887247432').value, '游标');
  assert.deepEqual(
    calls.map((call) => call.dataId),
    ['8887247431', '8887247432'],
  );
});

test('填空回填：UEditor 存在时走编辑器 setContent', () => {
  const store = new Map();
  globalThis.UE = {
    getEditor: (id) => ({
      setContent: (html) => store.set(id, html),
      getContent: () => store.get(id) ?? '',
      fireEvent: () => undefined,
    }),
  };
  try {
    const document = createDocument(renderFillQuestion());
    installSaveRecorder();
    const target = scanQuestions(document).targets[0];
    const result = applyBlank(target, ['静态链表', '游标']);
    assert.equal(result.ok, true, result.message);
    assert.equal(store.get('answerEditor8887247431'), '静态链表');
    assert.equal(store.get('answerEditor8887247432'), '游标');
  } finally {
    delete globalThis.UE;
  }
});

test('简答回填：写入编辑器并触发保存', () => {
  const document = createDocument(renderEssayQuestion());
  const calls = installSaveRecorder();
  const target = scanQuestions(document).targets[0];

  const result = applyEssay(target, '栈是后进先出，队列是先进先出。');
  assert.equal(result.ok, true, result.message);
  assert.equal(document.getElementById('answerEditor8887248001').value, '栈是后进先出，队列是先进先出。');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].qid, '888724800');
});

test('实验题回填：写进隐藏 textarea 背后的 UEditor，回读一致', () => {
  const store = installUEditorMock();
  try {
    const document = createDocument(renderLabQuestion());
    const target = scanQuestions(document).targets[0];

    const answer = 'db.students.aggregate([\n  { $lookup: { from: "scores", localField: "_id", foreignField: "sid", as: "s" } }\n])';
    const result = applyEssay(target, answer);

    assert.equal(result.ok, true, result.message);
    assert.match(store.get('answer405836169') ?? '', /\$lookup/u);
    // 隐藏 textarea 不参与写入（编辑器才是真控件）
    assert.equal(document.getElementById('answer405836169').value, '');
  } finally {
    delete globalThis.UE;
  }
});

test('实验题回填：直接写 iframe 里的 contenteditable body（没有 UE 实例也能写）', () => {
  const document = createDocument(renderLabQuestion());
  const iframe = document.querySelector('.edui-editor iframe');
  assert.ok(iframe, 'fixture 里应有编辑器 iframe');
  const inner = attachIframeBody(iframe);
  const target = scanQuestions(document).targets[0];

  const answer = 'db.students.aggregate([\n  { $lookup: { from: "scores" } }\n])';
  const result = applyEssay(target, answer);

  assert.equal(result.ok, true, result.message);
  const html = inner.body.innerHTML;
  assert.match(html, /\$lookup/u, `iframe body 里应写入答案：${html}`);
  assert.match(html, /<br>/u, '换行应转成 <br>');
  // 隐藏同步域保持不动，交给页面 saveWork 里的 sync() 去同步
  assert.equal(document.getElementById('answer405836169').value, '');
});

test('作业页整页保存：有 saveWork 就调一次并带 silentSuccess', () => {
  const calls = [];
  globalThis.saveWork = (options) => calls.push(options);
  try {
    assert.equal(savePageWork(), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.silentSuccess, true);
  } finally {
    delete globalThis.saveWork;
  }
});

test('没有 saveWork 的页面，整页保存报 false 而不是抛错', () => {
  assert.equal(savePageWork(), false);
});

test('预览模式：只报告不写入', async () => {
  const target = setupSingle();
  const plans = [
    {
      target,
      answer: null,
      strategy: 'number',
      status: 'ready',
      keys: ['B'],
      values: [],
      text: '',
      note: '',
    },
  ];
  const summary = await runPlans(plans, { delayMs: 0, dryRun: true, shouldStop: () => false });
  assert.equal(summary.filled, 1);
  assert.equal(document.getElementById('answer405842140').value, '');
});

test('运行中可中止', async () => {
  const target = setupSingle();
  const plans = [
    { target, answer: null, strategy: 'number', status: 'ready', keys: ['B'], values: [], text: '', note: '' },
  ];
  const summary = await runPlans(plans, { delayMs: 0, dryRun: false, shouldStop: () => true });
  assert.equal(summary.stopped, true);
  assert.equal(summary.filled, 0);
});
