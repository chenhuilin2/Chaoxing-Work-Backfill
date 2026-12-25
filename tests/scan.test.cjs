const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDocument,
  renderWorkQuestion,
  renderExamQuestion,
  renderFillQuestion,
  renderEssayQuestion,
  renderLabQuestion,
  installUEditorMock,
  attachIframeBody,
  htmlToDocument,
  attachFrameDocument,
  wireChoiceBehavior,
} = require('./dom-setup.cjs');
const {
  scanQuestions,
  hasQuestionContainers,
  scanAllFrames,
  hasQuestionContainersAnywhere,
  isStudyShell,
} = require('../.tmp/test/src/extractors/scan.js');

const EXPECTED_STEM = '在中国共产党历史上，第一个明确提出了“马克思主义中国化”的科学命题和重大任务的是（）。';

test('作业答题页：识别题号、题型、题干与 ABCD 选项', () => {
  const document = createDocument(renderWorkQuestion());
  wireChoiceBehavior(document);

  const { targets } = scanQuestions(document);
  assert.equal(targets.length, 1);
  const [target] = targets;

  assert.equal(target.qid, '405842140');
  assert.equal(target.number, 1);
  assert.equal(target.kind, 'single');
  assert.equal(target.stem, EXPECTED_STEM);
  assert.deepEqual(
    target.options.map((option) => `${option.key}:${option.text}`),
    ['A:毛泽东', 'B:李大钊', 'C:陈独秀', 'D:周恩来'],
  );
  assert.equal(target.fillable, true);
  assert.equal(target.existingAnswer, '');
});

test('试卷页：外层 div.TiMu 包裹整卷时，不能把整卷选项并进第一题', () => {
  // 真实试卷页最外层是 <div class="FullfanyaMarking TiMu">，若被当成一道题，
  // 第一题的选项会变成全卷所有选项（此前真机出现过的 bug）
  const body = `
    <div class="FullfanyaMarking TiMu" id="fanyaMarking">
      <div class="mark_table">
        ${renderExamQuestion({ qid: '888724707', number: 1 })}
        ${renderExamQuestion({ qid: '888724708', number: 2, stem: '第二题题干？' })}
      </div>
    </div>`;
  const document = createDocument(body);
  wireChoiceBehavior(document, 'exam');

  const { targets } = scanQuestions(document);
  assert.equal(targets.length, 2);
  for (const target of targets) {
    assert.equal(target.options.length, 4, `第 ${target.number} 题选项数应为 4`);
  }
  assert.equal(targets[0].stem, '算法分析通常采用( )?');
  assert.equal(targets[1].qid, '888724708');
});

test('已批阅视图：选项没有 onclick / 隐藏域时判为不可回填', () => {
  const body = `
    <div class="mark_item">
      <div class="questionLi" data="213718926">
        <h3 class="mark_name colorDeep">1.<span class="colorShallow">(单选题, 1.0 分)</span>
          <div>从本质上讲，信息安全管理是一个怎样的过程？</div>
        </h3>
        <ul class="mark_letter">
          <li><i>A、</i><a>一次性部署防火墙</a></li>
          <li><i>B、</i><a>持续性的管理风险</a></li>
        </ul>
      </div>
    </div>`;
  const document = createDocument(body);

  const { targets } = scanQuestions(document);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].options.length, 2);
  assert.equal(targets[0].fillable, false);
});

test('试卷页填空题：每个空带 editorId 与 dataId', () => {
  const document = createDocument(renderFillQuestion());
  const { targets } = scanQuestions(document);

  assert.equal(targets.length, 1);
  const [target] = targets;
  assert.equal(target.kind, 'blank');
  assert.equal(target.number, 37);
  assert.equal(target.blanks.length, 2);
  assert.equal(target.blanks[0].editorId, 'answerEditor8887247431');
  assert.equal(target.blanks[0].dataId, '8887247431');
  assert.equal(target.blanks[1].dataId, '8887247432');
  assert.equal(target.fillable, true);
});

test('试卷页简答题：识别为 essay 并拿到编辑器', () => {
  const document = createDocument(renderEssayQuestion());
  const { targets } = scanQuestions(document);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].kind, 'essay');
  assert.equal(targets[0].essay.editorId, 'answerEditor8887248001');
  assert.equal(targets[0].fillable, true);
});

test('判断题按 typeName 识别，不因只有两个选项被当成单选', () => {
  const document = createDocument(
    renderWorkQuestion({
      qid: '405842150',
      typeLabel: '判断题',
      typeName: '判断题',
      qtype: '3',
      stem: '中国共产党是中国工人阶级的先锋队。',
      choices: [
        ['A', '正确'],
        ['B', '错误'],
      ],
    }),
  );
  wireChoiceBehavior(document);
  const { targets } = scanQuestions(document);
  assert.equal(targets[0].kind, 'judge');
});

test('题干剥离题号与【题型】标记', () => {
  const document = createDocument(renderWorkQuestion({ number: 12 }));
  const { targets } = scanQuestions(document);
  assert.equal(targets[0].number, 12);
  assert.ok(!targets[0].stem.startsWith('12'));
  assert.ok(!targets[0].stem.includes('【单选题】'));
});

test('已有作答写入 existingAnswer，供「跳过已答」使用', () => {
  const document = createDocument(renderWorkQuestion());
  const hidden = document.getElementById('answer405842140');
  hidden.value = 'C';

  const { targets } = scanQuestions(document);
  assert.equal(targets[0].existingAnswer, 'C');
});

test('没有题目容器的页面不挂面板', () => {
  const document = createDocument('<div class="content">章节列表</div>');
  assert.equal(hasQuestionContainers(document), false);
  assert.equal(scanQuestions(document).targets.length, 0);
});

test('作业页实验题：answertype=4 + 隐藏 textarea 挂 UEditor，识别为可填简答', () => {
  installUEditorMock();
  try {
    const document = createDocument(renderLabQuestion());
    const { targets } = scanQuestions(document);
    assert.equal(targets.length, 1, `应识别出 1 道实验题：${targets.length}`);
    const [target] = targets;
    assert.equal(target.qid, '405836169');
    assert.equal(target.number, 1);
    assert.equal(target.kind, 'essay');
    assert.match(target.kindLabel, /实验题/u);
    // 标签不能把数字编码当题型名（否则界面显示「简答题 · 4」）
    assert.equal(target.kindLabel.includes('4'), false, `题型标签不该带数字编码：${target.kindLabel}`);
    assert.equal(target.essay?.editorId, 'answer405836169');
    assert.equal(target.fillable, true);
    assert.equal(target.existingAnswer, '');
  } finally {
    delete globalThis.UE;
  }
});

test('隐藏 textarea 背后没有 UEditor 时不能当成可写的简答编辑器', () => {
  const document = createDocument(renderLabQuestion());
  const { targets } = scanQuestions(document);
  assert.equal(targets[0].essay, null);
  assert.equal(targets[0].fillable, false);
});

test('实验题 iframe 可写：没有 UE 实例也能识别为可填，并能读到 iframe 里已有的答案', () => {
  const document = createDocument(renderLabQuestion());
  const iframe = document.querySelector('.edui-editor iframe');
  assert.ok(iframe, 'fixture 里应有编辑器 iframe');
  attachIframeBody(iframe, '<p>已经写过的内容</p>');

  const { targets } = scanQuestions(document);
  assert.equal(targets[0].fillable, true);
  assert.equal(targets[0].essay?.editorId, 'answer405836169');
  assert.match(targets[0].existingAnswer, /已经写过的内容/u);
});


test('章节练习页：学习页壳 + 嵌套 iframe 里的答题页，跨帧能扫到题目并读到章节标题', () => {
  const outer = htmlToDocument(`
    <div class="prev_title" title="导论1">导论1</div>
    <div id="coursetree"><span class="posCatalog_name">导论1</span></div>
    <div id="prev_tab"><ul class="prev_ul">
      <li role="option" class="active" title="章节练习"><span class="spanText">章节练习</span></li>
    </ul></div>
    <div id="mainid"><iframe id="iframe" info="card"></iframe></div>
  `);
  const iframe = outer.getElementById('iframe');
  const inner = htmlToDocument(renderWorkQuestion({ qid: '405842140' }));
  attachFrameDocument(iframe, inner);

  assert.equal(hasQuestionContainers(outer), false, '外层壳自己不该有题目容器');
  assert.equal(hasQuestionContainersAnywhere(outer), true, '应能在同源 iframe 里找到题目');
  assert.equal(isStudyShell(outer), true);
  assert.equal(isStudyShell(htmlToDocument('<div class="content">课程列表</div>')), false);

  const result = scanAllFrames(outer);
  assert.equal(result.targets.length, 1);
  assert.equal(result.targets[0].qid, '405842140');
  assert.equal(result.targets[0].kind, 'single');
  assert.equal(result.frame, inner, '应记录题目所在文档，回填时在它的 window 上调页面函数');
  assert.equal(result.title, '导论1', '标题优先取外层章节名');
});

test('跨帧扫描只认同源文档：读不到 contentDocument 的 iframe 直接跳过', () => {
  const outer = htmlToDocument('<div id="mainid"><iframe id="cross"></iframe></div>');
  const iframe = outer.getElementById('cross');
  Object.defineProperty(iframe, 'contentDocument', {
    get() {
      throw new Error('Blocked a frame with origin from accessing a cross-origin frame');
    },
    configurable: true,
  });

  assert.equal(hasQuestionContainersAnywhere(outer), false);
  const result = scanAllFrames(outer);
  assert.deepEqual(result.targets, []);
  assert.equal(result.frame, null);
});
