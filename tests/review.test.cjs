const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument, renderWorkQuestion } = require('./dom-setup.cjs');
const { readReviewAnswers, buildReviewAnswerText } = require('../.tmp/test/src/extractors/review.js');
const { parseAnswerText } = require('../.tmp/test/src/answers/parse.js');
const { buildPlans } = require('../.tmp/test/src/answers/match.js');
const { scanQuestions } = require('../.tmp/test/src/extractors/scan.js');

/** 章节测验解析页（新版 .newAnswerBx 模板，题号 + 正确答案都在题块里） */
function newAnswerQuestion(options = {}) {
  const {
    qid,
    number,
    answerType = '0',
    typeLabel = '单选题',
    stem = '题干内容（）',
    myAnswer = 'A',
    correctAnswer = 'B',
    correctBlock,
    extra = '',
  } = options;
  return `
  <div class="singleQuesId" data="${qid}">
    <div class="TiMu newTiMu ans-cc" data="${answerType}">
      <div class="Zy_TItle clearfix"><i class="fl">${number}</i>
        <div class="fontLabel"><span class="newZy_TItle">【${typeLabel}】</span>${stem}</div>
      </div>
      <ul class="Zy_ulTop">
        <li><i class="fl">A、</i><a>甲</a></li>
        <li><i class="fl">B、</i><a>乙</a></li>
      </ul>
      <div class="newAnswerBx">
        <div class="myAnswerBx">
          <div class="myAnswer"><span class="answerFont">我的答案：</span><div class="answerCon">${myAnswer}</div></div>
        </div>
        ${correctBlock ?? `<div class="correctAnswerBx">
          <div class="correctAnswer"><span class="answerFont">正确答案：</span><div class="answerCon">${correctAnswer}</div></div>
        </div>`}
      </div>
      ${extra}
      <input type="hidden" name="answertype${qid}" value="${answerType}" />
    </div>
  </div>`;
}

function chapterReviewHtml() {
  const essayBlock = `
    <div class="correctAnswerBx">
      <div class="correctAnswer"><span class="answerFont">正确答案：</span><p class="clear"></p></div>
      <div class="correctAnswer marTop6"><span><p>第一段答案。</p><p>第二段答案。</p></span></div>
    </div>`;
  const blankBlock = `
    <div class="mark_answer">
      <div class="mark_key"><span class="colorGreen">正确答案：</span></div>
      <div class="mark_fill colorGreen">
        <dl><dt>第1空</dt><dd>指针</dd><dt>第2空</dt><dd>游标</dd></dl>
      </div>
    </div>`;
  return `
    <div class="newTestTitle"><div class="TestTitle_name">章节测验</div></div>
    <h3 class="newTestType">一. 单选题（共1题）</h3>
    ${newAnswerQuestion({ qid: '700101', number: 1, answerType: '0', myAnswer: 'A', correctAnswer: 'B' })}
    <h3 class="newTestType">二. 多选题（共1题）</h3>
    ${newAnswerQuestion({ qid: '700102', number: 2, answerType: '1', typeLabel: '多选题', myAnswer: 'A', correctAnswer: 'A、B、D' })}
    <h3 class="newTestType">三. 判断题（共1题）</h3>
    ${newAnswerQuestion({ qid: '700103', number: 3, answerType: '3', typeLabel: '判断题', myAnswer: '错', correctAnswer: '对' })}
    <h3 class="newTestType">四. 简答题（共1题）</h3>
    ${newAnswerQuestion({ qid: '700104', number: 4, answerType: '4', typeLabel: '简答题', correctBlock: essayBlock })}
    <h3 class="newTestType">五. 填空题（共1题）</h3>
    ${newAnswerQuestion({ qid: '700105', number: 5, answerType: '2', typeLabel: '填空题', correctBlock: blankBlock })}
  `;
}

test('章节测验解析页：按模板提取单选 / 多选 / 判断 / 简答 / 填空的正确答案', () => {
  const document = createDocument(chapterReviewHtml());
  const result = readReviewAnswers(document);

  assert.equal(result.answers.length, 5);
  assert.equal(result.total, 5);
  const byNumber = Object.fromEntries(result.answers.map((item) => [item.number, item]));

  assert.deepEqual(
    { kind: byNumber[1].kind, answer: byNumber[1].answer },
    { kind: 'single', answer: 'B' },
    '单选题应取「正确答案 B」，不能取成「我的答案 A」',
  );
  assert.deepEqual(
    { kind: byNumber[2].kind, answer: byNumber[2].answer },
    { kind: 'multiple', answer: 'ABD' },
    '多选题答案应规整为字母串',
  );
  assert.deepEqual(
    { kind: byNumber[3].kind, answer: byNumber[3].answer },
    { kind: 'judge', answer: '对' },
  );
  assert.deepEqual(
    { kind: byNumber[4].kind, answer: byNumber[4].answer },
    { kind: 'essay', answer: '第一段答案。\n第二段答案。' },
    '简答题答案要从第二个 .correctAnswer 取正文并保留段落换行',
  );
  assert.deepEqual(
    { kind: byNumber[5].kind, answer: byNumber[5].answer },
    { kind: 'blank', answer: '指针｜游标' },
    '填空题多个空用｜拼接',
  );
});

test('试卷 / 作业批阅模板：.mark_answer .colorGreen 里的正确答案优先于我的答案', () => {
  const document = createDocument(`
    <div class="mark_item">
      <div class="type_tit">一. 单选题</div>
      <div class="questionLi" data="700201">
        <h3 class="mark_name colorDeep">6. <span class="colorShallow">(单选题)</span><div>批阅页题目</div></h3>
        <ul class="mark_letter"><li>A. 甲</li><li>B. 乙</li></ul>
        <div class="mark_answer">
          <div class="mark_key">
            <span class="colorDeep"><i>我的答案：</i><span class="stuAnswerContent">A</span></span>
            <span class="colorGreen"><i>正确答案：</i><span class="stuAnswerContent">D</span></span>
          </div>
        </div>
      </div>
    </div>`);
  const result = readReviewAnswers(document);
  assert.equal(result.answers.length, 1);
  assert.deepEqual(result.answers[0], { number: 6, kind: 'single', answer: 'D' });
});

test('未知结构：按「正确答案：」标签就近读取（独立块 / 同块两行都行）', () => {
  const document = createDocument(`
    <div class="questionLi" data="700301">
      <h3 class="mark_name colorDeep">7. <span class="colorShallow">(多选题)</span>无类名模板</h3>
      <div class="answerLines">
        <p>我的答案：A</p>
        <p>正确答案：C、D</p>
      </div>
    </div>
    <div class="questionLi" data="700302">
      <h3 class="mark_name colorDeep">8. <span class="colorShallow">(判断题)</span>同块两行</h3>
      <div class="answerSummary">我的答案：对<br>正确答案：错</div>
    </div>
    <div class="questionLi" data="700303">
      <h3 class="mark_name colorDeep">9. <span class="colorShallow">(单选题)</span>标签与答案分开</h3>
      <div class="answerLine"><span class="tag">正确答案：</span><span class="value">A</span></div>
    </div>`);
  const result = readReviewAnswers(document);
  const byNumber = Object.fromEntries(result.answers.map((item) => [item.number, item]));

  assert.equal(result.answers.length, 3);
  assert.deepEqual(
    { kind: byNumber[7].kind, answer: byNumber[7].answer },
    { kind: 'multiple', answer: 'CD' },
  );
  assert.deepEqual(
    { kind: byNumber[8].kind, answer: byNumber[8].answer },
    { kind: 'judge', answer: '错' },
  );
  assert.deepEqual(
    { kind: byNumber[9].kind, answer: byNumber[9].answer },
    { kind: 'single', answer: 'A' },
  );
});

test('隐藏的正确答案模板不会被当成解析页答案', () => {
  const document = createDocument(`
    <div class="singleQuesId" data="700901">
      <div class="TiMu newTiMu" data="0">
        <div class="Zy_TItle clearfix"><i class="fl">1</i><div class="fontLabel">题目</div></div>
        <div class="newAnswerBx">
          <div class="correctAnswerBx" style="display:none">
            <div class="correctAnswer"><span>正确答案：</span><div class="answerCon">D</div></div>
          </div>
        </div>
        <input type="hidden" name="answertype700901" value="0" />
      </div>
    </div>`);
  const result = readReviewAnswers(document);
  assert.equal(result.answers.length, 0);
});

test('普通答题页没有「正确答案」文本时不产生解析页答案', () => {
  const document = createDocument(renderWorkQuestion());
  const result = readReviewAnswers(document);
  assert.equal(result.answers.length, 0);
  assert.equal(result.total, 0);
});

test('解析页提取的答案导出成文本后，可被解析器读回并匹配重做后的题目', () => {
  const reviewDoc = createDocument(chapterReviewHtml());
  const result = readReviewAnswers(reviewDoc);
  const text = buildReviewAnswerText(result, '第五章 本章测验');

  const bank = parseAnswerText(text, { source: 'review' });
  assert.equal(bank.items.length, result.answers.length, `导出的文本应能被解析：${text.slice(0, 120)}`);
  const parsedByNumber = Object.fromEntries(bank.items.map((item) => [item.number, item]));
  assert.equal(parsedByNumber[1].answer, 'B');
  assert.equal(parsedByNumber[2].answer, 'ABD');
  assert.equal(parsedByNumber[3].answer, '对');
  assert.equal(parsedByNumber[4].answer, '第一段答案。\n第二段答案。');

  // 重做页（选项已清空）：拿解析页的答案重新生成计划，应全部 ready 且字母正确
  const reviewTwo = createDocument(`
    ${newAnswerQuestion({ qid: '700401', number: 1, myAnswer: '', correctAnswer: 'B' })}
    ${newAnswerQuestion({ qid: '700402', number: 2, myAnswer: '', correctAnswer: 'C' })}
  `);
  const extracted = readReviewAnswers(reviewTwo);
  const redoBank = parseAnswerText(buildReviewAnswerText(extracted, '练习'), { source: 'review' });
  const redoDoc = createDocument(
    renderWorkQuestion({ qid: '700401', number: 1 }) +
      renderWorkQuestion({
        qid: '700402',
        number: 2,
        stem: '第二题题干？',
        choices: [
          ['A', '甲'],
          ['B', '乙'],
          ['C', '丙'],
          ['D', '丁'],
        ],
      }),
  );
  const { targets } = scanQuestions(redoDoc);
  const plans = buildPlans(targets, redoBank, { skipAnswered: true });
  assert.equal(plans.length, 2);
  assert.deepEqual(
    plans.map((plan) => ({ status: plan.status, keys: plan.keys })),
    [
      { status: 'ready', keys: ['B'] },
      { status: 'ready', keys: ['C'] },
    ],
  );
});
