import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 端到端冒烟：把 dist 里的成品脚本放进 linkedom 造的答题页里跑一遍。
 *
 * 覆盖「挂载面板 → 扫描题目 → 解析粘贴的答案 → 逐题回填 → 回读校验」整条链路，
 * 断言的是用户最终看到的结果（隐藏域的值、填空框的值、保存调用），而不是内部函数。
 *
 * 注意：linkedom 不执行内联 onclick，所以选择题会走「隐藏域兜底」分支；
 * 真实浏览器里点击会由页面自己的 addChoice 处理，不会出现兜底提示。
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

const fixture = `
<div id="ZyBottom">
  <h3 class="newTestType">一. 单选题（共1题）</h3>
  <div class="singleQuesId" id="question111111111" data="111111111">
    <div class="TiMu newTiMu" data="0">
      <div class="Zy_TItle clearfix"><i class="fl">1</i>
        <div class="clearfix fontLabel"><span class="newZy_TItle">【单选题】</span>马克思主义中国化的第一个理论成果是（）。</div>
      </div>
      <div class="clearfix"><ul class="Zy_ulTop">
        <li onclick="addChoice(this);" qid="111111111" qtype="0" role="radio"><label><span class="num_option choice111111111" data="A">A</span></label><a class="after">邓小平理论</a></li>
        <li onclick="addChoice(this);" qid="111111111" qtype="0" role="radio"><label><span class="num_option choice111111111" data="B">B</span></label><a class="after">毛泽东思想</a></li>
        <li onclick="addChoice(this);" qid="111111111" qtype="0" role="radio"><label><span class="num_option choice111111111" data="C">C</span></label><a class="after">三个代表重要思想</a></li>
      </ul><input type="hidden" id="answer111111111" name="answer111111111" value=""></div>
    </div>
  </div>
  <h3 class="newTestType">二. 填空题（共1题）</h3>
  <div class="singleQuesId" id="question222222222" data="222222222">
    <div class="TiMu newTiMu" data="2">
      <div class="Zy_TItle clearfix"><i class="fl">2</i>
        <div class="clearfix fontLabel"><span class="newZy_TItle">【填空题】</span>静态链表用____描述链式存储结构。</div>
      </div>
      <div class="clearfix">
        <input type="text" id="answerEditor2222222221" name="answerEditor2222222221">
        <a href="javascript:;" onclick="saveQuestion('222222222','2222222221');">保存</a>
      </div>
    </div>
  </div>
</div>`;

const { document } = parseHTML(
  `<!doctype html><html><head><title>章节测验</title></head><body>${fixture}</body></html>`,
);
globalThis.document = document;
Object.defineProperty(document, 'location', {
  value: { href: 'https://mooc1.chaoxing.com/mooc-ans/api/work?api=1', pathname: '/mooc-ans/api/work' },
  configurable: true,
});
globalThis.location = document.location;

const saves = [];
globalThis.saveQuestion = (qid, dataId) => saves.push(`${qid}/${dataId}`);

const bundle = await readFile(path.join(root, 'dist', 'chaoxing-work-backfill.user.js'), 'utf8');
new Function(bundle)();

const host = document.getElementById('chaoxing-work-backfill-root');
assert(host, '面板没有挂载到页面');
const shadow = host.shadowRoot;
const status = () => shadow.querySelector('[data-role="status"]').textContent;

assert(/2 道题/.test(status()), `扫描状态不对：${status()}`);

// 默认只留入口浮标：面板关着、浮标可见；点一下才展开
const panelElement = shadow.querySelector('[data-role="panel"]');
const launcher = shadow.querySelector('[data-role="launcher"]');
assert(!launcher.hidden, '入口浮标没有显示');
assert(panelElement.dataset.open === 'false', '面板不应在进页面时自动展开');
launcher.click();
assert(panelElement.dataset.open === 'true', '点浮标没有展开面板');
assert(launcher.hidden, '面板展开后浮标应隐藏');

shadow.querySelector('[data-role="answer-text"]').value = '1. B\n2. 指针';
shadow.querySelector('[data-action="parse"]').click();
assert(/待填 2/.test(status()), `解析后状态不对：${status()}`);

shadow.querySelector('[data-action="start"]').click();
await new Promise((resolve) => setTimeout(resolve, 3500));

assert(document.getElementById('answer111111111').value === 'B', '选择题没有回填');
assert(document.getElementById('answerEditor2222222221').value === '指针', '填空题没有回填');
assert(saves.includes('222222222/2222222221'), '填空保存没有被触发');
assert(/成功 2/.test(status()), `回填结束状态不对：${status()}`);

console.log('冒烟通过：');
console.log(`  选择题答案 = ${document.getElementById('answer111111111').value}`);
console.log(`  填空题答案 = ${document.getElementById('answerEditor2222222221').value}`);
console.log(`  保存调用 = ${saves.join(', ')}`);
console.log(`  面板状态 = ${status()}`);

function assert(condition, message) {
  if (!condition) {
    console.error(`冒烟失败：${message}`);
    process.exit(1);
  }
}
