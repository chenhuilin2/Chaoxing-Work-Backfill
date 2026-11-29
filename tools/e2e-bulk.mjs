import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

/**
 * 整卷回归：25 道单选题 + 「从聊天窗口复制出来的转义 JSON」。
 *
 * 复现的是一次真实故障：用户粘的答案数组被 markdown 转义成 `\[ ... ]`，
 * 解析器只认以 `[` 开头的文本，于是整卷被判成「没有解析出答案」。
 * 这里一直跑到「隐藏域里的每个字母都等于期望」为止，防止再退化。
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

const TOTAL = 25;
const answers = Array.from({ length: TOTAL }, (_, index) => ['B', 'C', 'A'][index % 3]);

const fixture = answers
  .map((_, index) => {
    const number = index + 1;
    const qid = String(900000000 + number);
    const options = ['A', 'B', 'C', 'D']
      .map(
        (key) =>
          `<li onclick="addChoice(this);" qid="${qid}" qtype="0" role="radio"><label><span class="num_option choice${qid}" data="${key}">${key}</span></label><a class="after">选项${key}</a></li>`,
      )
      .join('');
    return `<div class="singleQuesId" id="question${qid}" data="${qid}">
      <div class="TiMu newTiMu" data="0">
        <div class="Zy_TItle clearfix"><i class="fl">${number}</i>
          <div class="clearfix fontLabel"><span class="newZy_TItle">【单选题】</span>第 ${number} 题的题干内容是（）</div>
        </div>
        <div class="clearfix"><ul class="Zy_ulTop">${options}</ul>
        <input type="hidden" id="answer${qid}" name="answer${qid}" value=""></div>
      </div>
    </div>`;
  })
  .join('\n');

const { document } = parseHTML(
  `<!doctype html><html><head><title>整卷 ${TOTAL} 题</title></head><body><div id="ZyBottom"><h3 class="newTestType">一. 单选题（共${TOTAL}题）</h3>${fixture}</div></body></html>`,
);
globalThis.document = document;
Object.defineProperty(document, 'location', {
  value: { href: 'https://mooc1.chaoxing.com/mooc-ans/api/work?api=1', pathname: '/mooc-ans/api/work' },
  configurable: true,
});
globalThis.location = document.location;
globalThis.saveQuestion = () => {};

new Function(await readFile(path.join(root, 'dist', 'chaoxing-work-backfill.user.js'), 'utf8'))();

const host = document.getElementById('chaoxing-work-backfill-root');
assert(host, '面板没有挂载到页面');
const shadow = host.shadowRoot;
const status = () => shadow.querySelector('[data-role="status"]').textContent;
assert(/25 道题/.test(status()), `扫描数量不对：${status()}`);

const stat = (name) => shadow.querySelector(`[data-stat="${name}"]`).textContent;
// 还没解析答案时，「待填」应等于页面里可回填的题数，而不是 0
assert.equal(stat('ready'), String(TOTAL), `未解析时待填应为可回填题数：${stat('ready')}`);

shadow.querySelector('[data-role="launcher"]').click();

// 延时下限是 200ms，测试里调到最小以免等 30 秒
const delayInput = shadow.querySelector('[data-setting="delaySeconds"]');
delayInput.value = '0.2';
delayInput.dispatchEvent(new Event('change', { bubbles: true }));

const body = answers
  .map((answer, index) => `{"number":${index + 1},"type":"单选","answer":"${answer}"}`)
  .join(',');
shadow.querySelector('[data-role="answer-text"]').value = `\\[${body}\\]`;
shadow.querySelector('[data-action="parse"]').click();

assert(/25 道题/.test(status()), `解析后没有生成 25 条计划：${status()}`);
const chips = [...shadow.querySelectorAll('.cwb-chip')];
assert.equal(chips.length, TOTAL, '状态方阵格子数不对');
assert.equal(
  chips.filter((chip) => chip.dataset.status === 'ready').length,
  TOTAL,
  '状态方阵里有题目不是 ready 状态',
);

shadow.querySelector('[data-action="start"]').click();
await new Promise((resolve) => setTimeout(resolve, 9000));

assert(/成功 25/.test(status()), `回填没有全部成功：${status()}`);
assert.equal(
  [...shadow.querySelectorAll('.cwb-chip[data-filled="true"]')].length,
  TOTAL,
  '回填后状态方阵没有全部点亮',
);

// 四张卡片要跟着回填走：待填归零、已填等于题数
assert.equal(stat('ready'), '0', `回填后「待填」应归零：${stat('ready')}`);
assert.equal(stat('filled'), String(TOTAL), `回填后「已填」应等于题数：${stat('filled')}`);
const wrong = answers
  .map((expected, index) => ({
    number: index + 1,
    expected,
    actual: document.getElementById(`answer${900000000 + index + 1}`).value,
  }))
  .filter((item) => item.actual !== item.expected);
assert.deepEqual(wrong, [], `这些题填错了：${JSON.stringify(wrong)}`);

console.log(`整卷回归通过：${TOTAL} 题全部解析、匹配并回填正确（输入为 \\[ … \\] 整段转义的 JSON）`);
