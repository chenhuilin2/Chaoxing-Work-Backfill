import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

/**
 * 章节练习「解析页 → 重做」回归。
 *
 * 解析页在章节练习 iframe 里，页面写出「我的答案」与「正确答案」；脚本要趁解析页
 * 还在时把正确答案自动放进「粘贴答案」输入框。用户点「重做」后选项被清空、答题
 * iframe 换成空白答题页，再点「开始回填」应直接把刚才的正确答案写进去。
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseHTML, Node, Element, HTMLElement, HTMLInputElement, HTMLTextAreaElement, Event } =
  await import('linkedom');

Object.assign(globalThis, { Node, Element, HTMLElement, HTMLInputElement, HTMLTextAreaElement, Event });
globalThis.window = globalThis;
globalThis.MouseEvent ??= class MouseEvent extends Event {
  constructor(type, init = {}) {
    super(type, { bubbles: init.bubbles, cancelable: init.cancelable });
  }
};
HTMLElement.prototype.scrollIntoView ??= function scrollIntoView() {};
HTMLElement.prototype.focus ??= function focus() {};
HTMLElement.prototype.blur ??= function blur() {};

const qids = [900000101, 900000102];
const correct = ['B', 'C'];
const myAnswers = ['A', 'A'];
/**
 * 新版重做页会把选项的 data 写成打乱的混淆码（界面字母仍按顺序 A/B/C/D），
 * 隐藏域写的是 data 码。这里复刻这种结构，解析页答案按界面字母也必须点对。
 */
const dataToken = [
  { A: 'C', B: 'A', C: 'D', D: 'B' },
  { A: 'D', B: 'C', C: 'A', D: 'B' },
];

/** 解析页（章节练习已完成后的答卷详情）：题块 + 我的答案 + 正确答案 */
function reviewBody() {
  return qids
    .map((qid, index) => {
      const options = ['A', 'B', 'C', 'D']
        .map((key) => `<li><i class="fl">${key}、</i><a>选项${key}</a></li>`)
        .join('');
      return `<div class="singleQuesId" data="${qid}">
        <div class="TiMu newTiMu ans-cc" data="0">
          <div class="Zy_TItle clearfix"><i class="fl">${index + 1}</i>
            <div class="fontLabel"><span class="newZy_TItle">【单选题】</span>章节练习第 ${index + 1} 题</div>
          </div>
          <ul class="Zy_ulTop">${options}</ul>
          <div class="newAnswerBx">
            <div class="myAnswerBx"><div class="myAnswer">
              <span class="answerFont">我的答案：</span><div class="answerCon">${myAnswers[index]}</div>
            </div></div>
            <div class="correctAnswerBx"><div class="correctAnswer">
              <span class="answerFont">正确答案：</span><div class="answerCon">${correct[index]}</div>
            </div></div>
          </div>
          <input type="hidden" name="answertype${qid}" value="0" />
        </div>
      </div>`;
    })
    .join('');
}

/** 重做后的空白答题页：选项清空、隐藏域为空，可点击 / 可回填 */
function redoBody() {
  return qids
    .map((qid, index) => {
      const options = ['A', 'B', 'C', 'D']
        .map(
          (key) =>
            `<li onclick="addChoice(this);" qid="${qid}" qtype="0" role="radio" aria-checked="false">
              <label class="fl before"><span class="num_option choice${qid}" data="${dataToken[index][key]}" name="answer${qid}">${key}</span></label>
              <a class="after">选项${key}</a>
            </li>`,
        )
        .join('');
      return `<div class="singleQuesId" id="question${qid}" data="${qid}">
        <div class="TiMu newTiMu" data="0">
          <div class="Zy_TItle clearfix"><i class="fl">${index + 1}</i>
            <div class="fontLabel"><span class="newZy_TItle">【单选题】</span>章节练习第 ${index + 1} 题</div>
          </div>
          <div class="clearfix"><ul class="Zy_ulTop">${options}</ul>
          <input type="hidden" id="answer${qid}" name="answer${qid}" value=""></div>
        </div>
      </div>`;
    })
    .join('');
}

// 外层壳：学生学习页（章节树 + 任务卡栏），题目在卡片 iframe 里
const { document } = parseHTML(`<!doctype html><html><head><title>学生学习页面</title></head><body>
  <div id="coursetree"><span class="posCatalog_name">第五章</span></div>
  <div id="prev_tab"><ul class="prev_ul">
    <li role="option" class="active" title="章节练习"><span class="num">1</span><span class="spanText">章节练习</span></li>
  </ul></div>
  <div id="mainid"><iframe id="frame" src="/mooc-ans/knowledge/cards?num=1"></iframe></div>
</body></html>`);

globalThis.document = document;
Object.defineProperty(document, 'location', {
  value: {
    href: 'https://mooc1.chaoxing.com/mycourse/studentstudy?chapterId=1200668730&courseId=265608653',
    pathname: '/mycourse/studentstudy',
  },
  configurable: true,
});
globalThis.location = document.location;

const frame = document.getElementById('frame');
const reviewDoc = parseHTML(`<!doctype html><html><head><title>章节练习解析</title></head><body>${reviewBody()}</body></html>`).document;
Object.defineProperty(frame, 'contentDocument', { value: reviewDoc, configurable: true });

new Function(await readFile(path.join(root, 'dist', 'chaoxing-work-backfill.user.js'), 'utf8'))();

const host = document.getElementById('chaoxing-work-backfill-root');
assert(host, '章节练习解析页没有挂载入口');
const shadow = host.shadowRoot;
const status = () => shadow.querySelector('[data-role="status"]').textContent;
const textarea = shadow.querySelector('[data-role="answer-text"]');

// 挂载时就应读取解析页的正确答案并放进粘贴区（不用点面板）
assert.match(status(), /解析页：已自动读取 2 道正确答案/u, `状态应提示已读取解析页答案：${status()}`);

// 还停在解析页就点「开始回填」：页面只读，应提示先点「重做」
shadow.querySelector('[data-role="launcher"]').click();
shadow.querySelector('[data-action="start"]').click();
await new Promise((resolve) => setTimeout(resolve, 300));
assert.match(status(), /当前是解析页（只读）/u, `解析页点回填应提示先重做：${status()}`);
shadow.querySelector('[data-action="close"]').click();
let autoText = textarea.value;
assert.ok(autoText.includes('"number": 1') && autoText.includes('"answer": "B"'), `粘贴区应被自动填入：${autoText.slice(0, 120)}`);
assert.ok(autoText.includes('"answer": "C"'), `第二题答案应为 C：${autoText.slice(0, 200)}`);

// 等一轮轮询：仍停在解析页时，内容不应变来变去
await new Promise((resolve) => setTimeout(resolve, 1200));
assert.equal(textarea.value, autoText, '解析页内容没变时不该重复写粘贴区');

// 用户点「重做」：答题 iframe 换成清空后的答题页（解析页 DOM 消失）
const redoDoc = parseHTML(`<!doctype html><html><head><title>章节练习</title></head><body><div id="ZyBottom">${redoBody()}</div></body></html>`).document;
Object.defineProperty(frame, 'contentDocument', { value: redoDoc, configurable: true });
globalThis.addChoice = () => {};
// 复刻新版页面自己的 addChoice：选中态加在界面选项上，隐藏域写该选项的 data 混淆码
redoDoc.querySelectorAll('li[onclick]').forEach((li) => {
  li.addEventListener('click', () => {
    const qid = li.getAttribute('qid');
    const span = li.querySelector('.num_option');
    redoDoc.querySelectorAll(`.choice${qid}`).forEach((node) => node.classList.remove('check_answer'));
    redoDoc.querySelectorAll(`li[qid="${qid}"]`).forEach((node) => node.setAttribute('aria-checked', 'false'));
    span.classList.add('check_answer');
    li.setAttribute('aria-checked', 'true');
    redoDoc.getElementById(`answer${qid}`).value = span.getAttribute('data');
  });
});

// 再等一轮轮询：重做页没有正确答案，不能把粘贴区清空或覆盖
await new Promise((resolve) => setTimeout(resolve, 1200));
assert.equal(textarea.value, autoText, '重做后粘贴区里的解析页答案应保留');

// 打开面板 → 点「开始回填」：自动解析粘贴区文本并写入重做后的答题页
const delayInput = shadow.querySelector('[data-setting="delaySeconds"]');
delayInput.value = '0.2';
delayInput.dispatchEvent(new Event('change', { bubbles: true }));
shadow.querySelector('[data-role="launcher"]').click();
shadow.querySelector('[data-action="start"]').click();
await new Promise((resolve) => setTimeout(resolve, 2600));

assert.match(status(), /成功 2/u, `重做后回填没有全部成功：${status()}`);
const wrong = qids
  .map((qid, index) => {
    const selectedSpan = redoDoc.querySelector(`.choice${qid}.check_answer`);
    const selectedDisplay = (selectedSpan?.textContent ?? '').trim();
    const selectedToken = selectedSpan?.getAttribute('data') ?? '';
    const hiddenValue = redoDoc.getElementById(`answer${qid}`)?.value ?? '';
    return {
      qid,
      selectedDisplay,
      selectedToken,
      hiddenValue,
      expectedDisplay: correct[index],
      expectedToken: dataToken[index][correct[index]],
    };
  })
  .filter(
    (item) =>
      item.selectedDisplay !== item.expectedDisplay ||
      item.selectedToken !== dataToken[qids.indexOf(item.qid)][item.expectedDisplay] ||
      item.hiddenValue !== item.expectedToken,
  );
assert.deepEqual(
  wrong,
  [],
  `重做后界面选中的选项或隐藏域不对（界面字母是答案字母，隐藏域应是该选项的 data 码）：${JSON.stringify(wrong)}`,
);

console.log(`解析页自动提取回归通过：读取 ${qids.length} 道正确答案进粘贴区，重做后直接回填正确`);
