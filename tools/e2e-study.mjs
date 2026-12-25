import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

/**
 * 章节练习 / 章节测验页回归。
 *
 * 复现真实结构（2026-09 采集快照确认为四层 iframe）：
 *   学生学习页（#coursetree 目录 + #prev_tab 任务卡栏 + #mainid）→ 答题 iframe（懒加载）
 * 任务卡停在「视频」时，答题 iframe 还没加载、页面里没有任何题目 DOM。面板必须：
 *   1) 在顶层窗口挂上入口（不再只认「当前文档有答题容器」）；
 *   2) 点开面板时自动点「章节练习」任务卡并等题目出现；
 *   3) 跨同源 iframe 扫描题目、把答案回填进内层文档的控件。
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

const TOTAL = 2;
const qids = [900000101, 900000102];
const expected = ['B', 'A'];

function workBody() {
  return qids
    .map((qid, index) => {
      const options = ['A', 'B', 'C', 'D']
        .map(
          (key) =>
            `<li qid="${qid}" qtype="0" role="radio"><label><span class="num_option choice${qid}" data="${key}">${key}</span></label><a class="after">选项${key}</a></li>`,
        )
        .join('');
      return `<div class="singleQuesId" id="question${qid}" data="${qid}">
        <div class="TiMu newTiMu" data="0">
          <div class="Zy_TItle clearfix"><i class="fl">${index + 1}</i>
            <div class="clearfix fontLabel"><span class="newZy_TItle">【单选题】</span>章节练习第 ${index + 1} 题</div>
          </div>
          <div class="clearfix"><ul class="Zy_ulTop">${options}</ul>
          <input type="hidden" id="answer${qid}" name="answer${qid}" value=""></div>
        </div>
      </div>`;
    })
    .join('');
}

// 外层壳：学生学习页面
const { document } = parseHTML(`<!doctype html><html><head><title>学生学习页面</title></head><body>
  <div class="prev_title" title="导论1">导论1</div>
  <div id="coursetree"><span class="posCatalog_select"><span class="posCatalog_name">导论1</span></span></div>
  <div id="prev_tab"><ul class="prev_ul">
    <li role="option" class="active" title="视频"><span class="num">1</span><span class="spanText">视频</span></li>
    <li role="option" title="章节练习"><span class="num">2</span><span class="spanText">章节练习</span></li>
  </ul></div>
  <div id="mainid"><iframe id="iframe" info="card" src="/mooc-ans/knowledge/cards?num=1"></iframe></div>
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

// 模拟页面自己的任务卡切换：点击「章节练习」→ active 类迁移 → 300ms 后懒加载答题 iframe
const cardFrame = document.getElementById('iframe');
const tabs = [...document.querySelectorAll('#prev_tab li')];
let tabSwitches = 0;
tabs[1].addEventListener('click', () => {
  tabSwitches += 1;
  tabs.forEach((tab) => tab.classList.remove('active'));
  tabs[1].classList.add('active');
  setTimeout(() => {
    const { document: inner } = parseHTML(
      `<!doctype html><html><head><title>做作业</title></head><body><div id="ZyBottom">${workBody()}</div></body></html>`,
    );
    Object.defineProperty(cardFrame, 'contentDocument', { value: inner, configurable: true });
  }, 300);
});

new Function(await readFile(path.join(root, 'dist', 'chaoxing-work-backfill.user.js'), 'utf8'))();

const host = document.getElementById('chaoxing-work-backfill-root');
assert(host, '章节练习页（停在视频卡、iframe 未加载）没有挂面板入口');
const shadow = host.shadowRoot;
const status = () => shadow.querySelector('[data-role="status"]').textContent;
const stat = (name) => shadow.querySelector(`[data-stat="${name}"]`).textContent;

assert.equal(tabSwitches, 0, '挂载阶段不该擅自切任务卡');
assert.match(status(), /学习页面/u, `初始提示应说明这是学习页面：${status()}`);
assert.equal(document.getElementById('chaoxing-work-backfill-root').shadowRoot.querySelectorAll('[data-role="launcher"]').length, 1);

// 点开入口 → 自动点「章节练习」卡并等题目 iframe 懒加载出来
shadow.querySelector('[data-role="launcher"]').click();
await new Promise((resolve) => setTimeout(resolve, 1600));

assert.equal(tabSwitches, 1, '点开面板后应自动切到题目任务卡');
assert.equal(stat('total'), String(TOTAL), `跨帧扫描题目数不对：${stat('total')} / 状态 ${status()}`);
assert.match(status(), /已识别 2 道题/u);

// 预览 + 回填：写入内层文档的隐藏域 / 选项
const delayInput = shadow.querySelector('[data-setting="delaySeconds"]');
delayInput.value = '0.2';
delayInput.dispatchEvent(new Event('change', { bubbles: true }));

shadow.querySelector('[data-role="answer-text"]').value = '1. B\n2. A';
shadow.querySelector('[data-action="parse"]').click();
assert.equal(shadow.querySelectorAll('.cwb-chip').length, TOTAL, `解析后计划数不对：${status()}`);

shadow.querySelector('[data-action="start"]').click();
await new Promise((resolve) => setTimeout(resolve, 2600));

assert.match(status(), /成功 2/u, `回填没有全部成功：${status()}`);
const inner = cardFrame.contentDocument;
assert(inner, '内层答题 iframe 应已加载');
const wrong = qids
  .map((qid, index) => ({
    qid,
    expected: expected[index],
    actual: inner.getElementById(`answer${qid}`)?.value ?? '',
  }))
  .filter((item) => item.actual !== item.expected);
assert.deepEqual(wrong, [], `内层答题页的答案不对：${JSON.stringify(wrong)}`);

// 只挂一份入口：iframe 内外都不该有第二个面板
assert.equal(inner.getElementById('chaoxing-work-backfill-root'), null, '内层 iframe 不该再挂一份面板');

console.log(
  `章节练习回归通过：入口挂在外层、任务卡自动切换 ${tabSwitches} 次、跨 iframe 识别 ${TOTAL} 题并回填正确`,
);
