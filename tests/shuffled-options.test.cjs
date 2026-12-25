const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('./dom-setup.cjs');
const { scanQuestions } = require('../.tmp/test/src/extractors/scan.js');
const { applyChoice, readSelectedKeys } = require('../.tmp/test/src/fill/choice.js');

/**
 * 2026 新版章节练习 / 重做答题页：选项的 `data` 被打乱成混淆码，界面字母仍是 A/B/C/D。
 *
 * 真实抓到的结构（题 405842654）：
 *   <span class="num_option choice405842654" data="D">B</span>
 *   <span class="num_option choice405842654" data="B">C</span>
 * 隐藏域写的是 data 混淆码（点界面 C 时隐藏域是 B 之类），而解析页与答案汇总里的
 * A/B/C/D 指的是界面显示字母。之前按 data 取选项键，会点到显示别的字母的选项，
 * 日志却因为隐藏域值碰巧等于答案而显示 ✓。
 */

const QID = '405842655';
const DATA_BY_DISPLAY = { A: 'C', B: 'A', C: 'D', D: 'B' };
const OPTIONS = [
  ['A', '和谐社会'],
  ['B', '以经济发展为第一位'],
  ['C', '以人为本'],
  ['D', '全面协调可持续'],
];

function shuffledHtml() {
  const rows = OPTIONS.map(([letter, text]) => {
    const token = DATA_BY_DISPLAY[letter];
    return `<li class="font-cxsecret before-after" onclick="addChoice(this);" qid="${QID}" qtype="0" role="radio"
        aria-label="${token} ${text}选择" aria-checked="false" aria-pressed="false">
        <label class="fl before"><span class="num_option choice${QID}" name="answer${QID}" data="${token}">${letter}</span></label>
        <a tabindex="-1" href="javascript:void(0);" class="fl after">${text}</a>
        <div class="clear"></div>
      </li>`;
  }).join('');
  return `<div class="singleQuesId" id="question${QID}" data="${QID}">
    <div class="TiMu newTiMu" data="0">
      <div class="Zy_TItle clearfix"><i class="fl" tabindex="0" role="option">2</i>
        <div class="clearfix fontLabel"><span class="newZy_TItle">【单选题】</span>题干</div>
      </div>
      <div class="clearfix">
        <ul class="Zy_ulTop w-top fl" tabindex="-1" aria-hidden="true">${rows}</ul>
        <input type="hidden" name="answer${QID}" id="answer${QID}" value="" />
        <input type="hidden" id="answertype${QID}" name="answertype${QID}" value="0" />
      </div>
    </div>
  </div>`;
}

/** 复刻新版 addChoice：写隐藏域时用的是选项的 data 混淆码，不是界面字母 */
function wireShuffledChoice(document) {
  document.querySelectorAll(`li[qid="${QID}"]`).forEach((li) => {
    li.addEventListener('click', () => {
      const span = li.querySelector('.num_option');
      document.querySelectorAll(`.choice${QID}`).forEach((item) => item.classList.remove('check_answer'));
      document.querySelectorAll(`li[qid="${QID}"]`).forEach((item) => {
        item.setAttribute('aria-checked', 'false');
        item.setAttribute('aria-pressed', 'false');
      });
      span.classList.add('check_answer');
      li.setAttribute('aria-checked', 'true');
      li.setAttribute('aria-pressed', 'true');
      const hidden = document.getElementById(`answer${QID}`);
      if (hidden) hidden.value = span.getAttribute('data') ?? '';
    });
  });
}

test('data 混淆码：选项键按界面显示字母取，而不是 data', () => {
  const document = createDocument(shuffledHtml());
  const { targets } = scanQuestions(document);
  assert.equal(targets.length, 1);
  assert.deepEqual(
    targets[0].options.map((option) => `${option.key}:${option.text}`),
    OPTIONS.map(([letter, text]) => `${letter}:${text}`),
    '选项字母必须对应界面上的 A/B/C/D（data 是打乱的）',
  );
});

test('data 混淆码：答案 C 要点中界面 C（以人为本），隐藏域写该选项的 data 码', () => {
  const document = createDocument(shuffledHtml());
  wireShuffledChoice(document);
  const target = scanQuestions(document).targets[0];

  const result = applyChoice(target, ['C']);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.actual, 'C');
  assert.equal(readSelectedKeys(target), 'C');

  const selected = document.querySelector(`li[aria-checked="true"]`);
  assert.ok(selected, '应有选项被选中');
  assert.match(selected.textContent ?? '', /以人为本/u, `点错选项了：${selected.textContent}`);
  assert.equal(
    document.getElementById(`answer${QID}`).value,
    DATA_BY_DISPLAY.C,
    '隐藏域应写被点选项的 data 混淆码（与页面自己的 addChoice 一致）',
  );
});

test('data 混淆码：已作答时 existingAnswer 取界面字母，不取隐藏域混淆码', () => {
  const document = createDocument(shuffledHtml());
  wireShuffledChoice(document);
  applyChoice(scanQuestions(document).targets[0], ['C']);

  const rescanned = scanQuestions(document).targets[0];
  assert.equal(document.getElementById(`answer${QID}`).value, DATA_BY_DISPLAY.C);
  assert.equal(rescanned.existingAnswer, 'C', '界面选的是 C，existingAnswer 不能被 data 码带偏');
});

test('data 混淆码：页面点击无反应时，隐藏域兜底也写该选项的 data 码', () => {
  const document = createDocument(shuffledHtml());
  // 不挂 addChoice 行为，模拟页面 handler 失效
  const target = scanQuestions(document).targets[0];
  const result = applyChoice(target, ['C']);
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /隐藏域兜底/u);
  assert.equal(readSelectedKeys(target), 'C');
  assert.equal(
    document.getElementById(`answer${QID}`).value,
    DATA_BY_DISPLAY.C,
    '兜底写隐藏域也要按选项 data 码，不能把界面字母 C 直接写进去',
  );
});
