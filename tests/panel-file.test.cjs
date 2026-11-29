const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('./dom-setup.cjs');

function installStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
}

const settings = {
  delayMs: 1200,
  skipAnswered: true,
  dryRun: false,
  aiEndpoint: 'https://api.deepseek.com/v1/chat/completions',
  aiKey: '',
  aiModel: 'deepseek-chat',
  aiBatch: 12,
  enableDrag: true,
  rememberPanelPosition: true,
};

function setup() {
  installStorage();
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 800;
  const received = [];
  const document = createDocument('<div class="page"></div>');
  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const noop = () => undefined;
  const panel = new Panel(settings, {
    onScan: noop,
    onParse: noop,
    onCopyPrompt: noop,
    onRunAi: noop,
    onStart: noop,
    onStop: noop,
    onSettingsChange: noop,
    onFile: (file) => received.push(file),
    onOpen: noop,
  });
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  return {
    received,
    shadow,
    panel,
    zone: shadow.querySelector('[data-role="dropzone"]'),
    input: shadow.querySelector('[data-role="file"]'),
    pick: shadow.querySelector('[data-action="pick-file"]'),
    fileName: shadow.querySelector('[data-role="file-name"]'),
    hint: shadow.querySelector('[data-role="drop-hint"]'),
    status: () => shadow.querySelector('[data-role="status"]').textContent,
  };
}

function dragEvent(type, files = [], types = ['Files']) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files, dropEffect: 'none', types },
  });
  return event;
}

function file(name, content = '1. B') {
  return new File([content], name, { type: 'text/plain' });
}

test('只有「导入文件」按钮能拉起资源管理器，输入框区域不触发', () => {
  const { zone, input, pick } = setup();
  assert.equal(input.isConnected, true);
  assert.equal(input.hidden, true, 'input 本身不应显示');

  let opened = 0;
  input.click = () => {
    opened += 1;
  };

  // 点输入区的空白处：什么都不该发生
  zone.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(opened, 0, '输入区空白处不应该打开文件对话框');

  pick.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(opened, 1, '按钮应触发一次 input.click()');
});

test('一栏到底：粘贴、导入、AI 直连都在同一列，没有标签页', () => {
  const { shadow } = setup();
  assert.equal(shadow.querySelectorAll('[data-tab]').length, 0, '标签页已取消');
  assert.equal(shadow.querySelectorAll('[data-pane]').length, 0, '分页面板已取消');

  const zone = shadow.querySelector('[data-role="dropzone"]');
  assert.ok(zone.querySelector('[data-role="answer-text"]'), '粘贴框本身即拖放区');

  // 三个动作并成一行：解析并预览（主按钮）→ 复制 AI 提示词 → 导入文件
  const row = zone.nextElementSibling;
  const actions = [...row.querySelectorAll('[data-action]')].map((button) => button.dataset.action);
  assert.deepEqual(actions, ['parse', 'copy-prompt', 'pick-file'], '三个按钮应在同一行且顺序固定');

  const parse = row.querySelector('[data-action="parse"]');
  assert.equal(parse.textContent.trim(), '解析并预览');
  assert.match(parse.className, /cwb-button-primary/u, '只有解析是主按钮');
  assert.equal(row.querySelector('[data-action="copy-prompt"]').textContent.trim(), '复制 AI 提示词');
  assert.equal(row.querySelector('[data-action="pick-file"]').textContent.trim(), '导入文件');

  // 「复制 AI 提示词」只保留一个：AI 区块不再重复放一份
  assert.equal(shadow.querySelectorAll('[data-action="copy-prompt"]').length, 1, '不应出现两个复制提示词按钮');

  // AI 直连按钮排在同一栏、粘贴之后；接口字段已经全部搬进设置页
  const divider = shadow.querySelector('.cwb-divider');
  assert.ok(divider, '两条路径之间应有分隔说明');
  assert.ok(row.compareDocumentPosition(divider) & 4, '分隔线应排在动作行之后');
  const runAi = shadow.querySelector('[data-action="run-ai"]');
  assert.ok(runAi, '缺少 AI 直连答题按钮');
  assert.ok(divider.compareDocumentPosition(runAi) & 4, 'AI 直连答题应排在分隔线之后');
  assert.equal(shadow.querySelector('.cwb-body [data-setting="aiKey"]'), null, '接口字段不该再占主界面');
});

test('拖入文件：高亮 → 松开后回调并显示文件名', () => {
  const { zone, received, fileName, hint } = setup();
  const idleHint = hint.textContent;

  const over = dragEvent('dragover');
  zone.dispatchEvent(over);
  assert.equal(over.defaultPrevented, true, 'dragover 必须阻止默认行为，否则浏览器会打开文件');
  assert.equal(zone.dataset.state, 'over');
  assert.match(hint.textContent, /松手导入/u, '悬停时应提示松手会发生什么');

  const drop = dragEvent('drop', [file('复习.txt')]);
  zone.dispatchEvent(drop);
  assert.equal(zone.dataset.state, 'idle');
  assert.equal(hint.textContent, idleHint, '松开后提示应复原');
  assert.equal(received.length, 1);
  assert.equal(received[0].name, '复习.txt');
  assert.equal(fileName.hidden, false);
  assert.match(fileName.textContent, /复习\.txt/u);
});

test('拖入文字/链接不拦：浏览器默认插入照旧', () => {
  const { zone, received } = setup();
  const over = dragEvent('dragover', [], ['text/plain']);
  zone.dispatchEvent(over);
  assert.equal(over.defaultPrevented, false, '非文件拖拽不应被拦截');
  assert.equal(zone.dataset.state, 'idle', '不应高亮成拖放状态');
  assert.equal(received.length, 0);
});

test('拖入不支持的类型：不回调，并说明原因', () => {
  const { zone, received, fileName, status } = setup();
  zone.dispatchEvent(dragEvent('drop', [file('答案.pdf')]));

  assert.equal(received.length, 0);
  assert.equal(fileName.hidden, true, '被拒绝时不应显示已导入');
  assert.match(status(), /不支持 答案\.pdf/u);
});

test('dragleave 移到区域外才复位高亮', () => {
  const { zone } = setup();
  zone.dispatchEvent(dragEvent('dragenter'));
  assert.equal(zone.dataset.state, 'over');

  // relatedTarget 仍在区域内（移动到子元素），保持高亮
  const inside = new Event('dragleave', { bubbles: true });
  Object.defineProperty(inside, 'relatedTarget', { value: zone.firstElementChild });
  zone.dispatchEvent(inside);
  assert.equal(zone.dataset.state, 'over');

  const outside = new Event('dragleave', { bubbles: true });
  Object.defineProperty(outside, 'relatedTarget', { value: null });
  zone.dispatchEvent(outside);
  assert.equal(zone.dataset.state, 'idle');
});

test('通过「导入文件」按钮选择文件也走同一套校验与文件名展示', () => {
  const { input, shadow, received, fileName } = setup();
  Object.defineProperty(input, 'files', { value: [file('答案.json', '[]')], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));

  assert.equal(received.length, 1);
  assert.equal(fileName.hidden, false);
  assert.match(shadow.querySelector('[data-role="file-name"]').textContent, /答案\.json/u);
});

test('文件掉在面板别处时被拦下并提示，不会让浏览器打开文件', () => {
  const { shadow, status, received } = setup();
  const host = shadow.host ?? shadow.getRootNode().host;
  const drop = dragEvent('drop', [file('复习.txt')]);

  host.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true, '必须阻止浏览器默认打开文件');
  assert.match(status(), /粘贴答案/u);
  assert.equal(received.length, 0, '没对准输入框就不应该导入');
});

test('回填状态区是方阵：一格一道题，已填的格子点亮', () => {
  const { panel, shadow } = setup();
  panel.renderPlans(
    [
      { number: '1', kind: '单选', answer: 'B', status: 'ready', note: '', filled: true },
      { number: '2', kind: '单选', answer: '', status: 'missing', note: '缺答案' },
      { number: '3', kind: '填空', answer: '指针', status: 'ready', note: '' },
    ],
    3,
  );

  const chips = [...shadow.querySelectorAll('.cwb-chip')];
  assert.deepEqual(
    chips.map((chip) => chip.textContent.trim()),
    ['1', '2', '3'],
    '每个格子显示题号',
  );
  assert.equal(chips[0].dataset.status, 'ready');
  assert.equal(chips[0].dataset.filled, 'true', '填成功的格子应点亮');
  assert.equal(chips[1].dataset.status, 'missing');
  assert.equal(chips[2].hasAttribute('data-filled'), false);
  // 题型/答案从格子里挪到 title，悬停仍能看到
  assert.match(chips[0].title, /第 1 题/u);
  assert.match(chips[0].title, /单选/u);
  assert.match(chips[0].title, /B/u);
  // 旧的「题号 题型 答案 状态」表头已被方阵取代
  assert.equal(shadow.querySelector('.cwb-plan-head'), null);
  assert.equal(shadow.querySelectorAll('.cwb-plan-row').length, 0);
});
