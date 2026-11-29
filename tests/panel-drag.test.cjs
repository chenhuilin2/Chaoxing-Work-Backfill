const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('./dom-setup.cjs');

// localStorage 桩：设置模块与位置记忆都按 try/catch 访问，Node 里补一个即可
function installStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  return store;
}

const baseSettings = {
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

function callbacks() {
  const noop = () => undefined;
  return {
    onScan: noop,
    onParse: noop,
    onCopyPrompt: noop,
    onRunAi: noop,
    onStart: noop,
    onStop: noop,
    onSettingsChange: noop,
    onFile: noop,
  };
}

function pointerEvent(type, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'clientY', { value: y });
  Object.defineProperty(event, 'button', { value: 0 });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}

function setup(settings = baseSettings) {
  installStorage();
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 800;
  const document = createDocument('<div class="page"></div>');
  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const panel = new Panel(settings, callbacks());
  panel.mount();
  const host = document.getElementById('chaoxing-work-backfill-root');
  const shadow = host.shadowRoot;
  return {
    panel,
    document,
    shadow,
    header: shadow.querySelector('.cwb-header'),
    panelElement: shadow.querySelector('[data-role="panel"]'),
  };
}

test('按住标题栏拖动会移动面板，松手后记住位置', () => {
  const { header, panelElement } = setup();

  header.dispatchEvent(pointerEvent('pointerdown', 500, 100));
  header.dispatchEvent(pointerEvent('pointermove', 600, 150));

  assert.equal(panelElement.style.left, '100px');
  assert.equal(panelElement.style.top, '50px');
  assert.equal(panelElement.style.right, 'auto');

  header.dispatchEvent(pointerEvent('pointerup', 600, 150));
  const saved = JSON.parse(globalThis.localStorage.getItem('cwb:panel-position'));
  assert.deepEqual(saved, { left: 100, top: 50 });
});

test('拖动被夹在视口内：向左上拖不会越过 0', () => {
  const { header, panelElement } = setup();
  header.dispatchEvent(pointerEvent('pointerdown', 100, 100));
  header.dispatchEvent(pointerEvent('pointermove', -400, -300));
  assert.equal(panelElement.style.left, '0px');
  assert.equal(panelElement.style.top, '0px');
});

test('拖动纵向最多只能把面板推到「只剩标题栏」', () => {
  const { header, panelElement } = setup();
  header.dispatchEvent(pointerEvent('pointerdown', 100, 100));
  header.dispatchEvent(pointerEvent('pointermove', 100, 5000));
  assert.equal(panelElement.style.top, `${800 - 48}px`);
});

test('关掉「允许拖动」后，按下标题栏不会位移', () => {
  const { header, panelElement } = setup({ ...baseSettings, enableDrag: false });
  header.dispatchEvent(pointerEvent('pointerdown', 500, 100));
  header.dispatchEvent(pointerEvent('pointermove', 620, 200));
  assert.equal(panelElement.style.left, '');
  assert.equal(panelElement.style.top, '');
});

test('标题栏上的关闭按钮不会触发拖动', () => {
  const { shadow, panelElement } = setup();
  const closeButton = shadow.querySelector('.cwb-header .cwb-icon');
  closeButton.dispatchEvent(pointerEvent('pointerdown', 500, 100));
  closeButton.dispatchEvent(pointerEvent('pointermove', 620, 200));
  assert.equal(panelElement.style.left, '');
});

test('新面板挂载时恢复上次保存的位置', () => {
  setup();
  globalThis.localStorage.setItem('cwb:panel-position', JSON.stringify({ left: 240, top: 160 }));

  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const document = createDocument('<div class="page"></div>');
  document.getElementById('chaoxing-work-backfill-root')?.remove();
  const panel = new Panel(baseSettings, callbacks());
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  const element = shadow.querySelector('[data-role="panel"]');

  assert.equal(element.style.left, '240px');
  assert.equal(element.style.top, '160px');
});

test('关掉「记住位置」后不写存储，也不恢复旧位置', () => {
  setup();
  globalThis.localStorage.setItem('cwb:panel-position', JSON.stringify({ left: 240, top: 160 }));

  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const document = createDocument('<div class="page"></div>');
  const panel = new Panel({ ...baseSettings, rememberPanelPosition: false }, callbacks());
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  const element = shadow.querySelector('[data-role="panel"]');
  const header = shadow.querySelector('.cwb-header');

  assert.equal(element.style.left, '');

  header.dispatchEvent(pointerEvent('pointerdown', 500, 100));
  header.dispatchEvent(pointerEvent('pointermove', 600, 150));
  header.dispatchEvent(pointerEvent('pointerup', 600, 150));
  assert.equal(globalThis.localStorage.getItem('cwb:panel-position'), null);
});

test('恢复位置时必须清掉 bottom：否则 top 与 bottom 同时存在会把面板拉出空白', () => {
  setup();
  globalThis.localStorage.setItem('cwb:panel-position', JSON.stringify({ left: 240, top: 160 }));

  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const document = createDocument('<div class="page"></div>');
  const panel = new Panel(baseSettings, callbacks());
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  const element = shadow.querySelector('[data-role="panel"]');

  assert.equal(element.style.top, '160px');
  assert.equal(element.style.bottom, 'auto', 'top 与 CSS 的 bottom:96px 同时存在会拉伸面板');
  // 高度上限要跟着 top 算（测试里 innerHeight = 800）：800 - 160 - 12
  assert.equal(element.style.maxHeight, '628px', '按 top 定位时高度上限必须跟着 top 收，否则会伸出屏幕');
});

test('拖动面板时清掉 bottom，高度回到内容高度', () => {
  const { shadow, panelElement: element } = setup();
  const header = shadow.querySelector('.cwb-header');
  header.dispatchEvent(pointerEvent('pointerdown', 900, 120));
  header.dispatchEvent(pointerEvent('pointermove', 700, 260));
  header.dispatchEvent(pointerEvent('pointerup', 700, 260));

  assert.equal(element.style.bottom, 'auto');
});
