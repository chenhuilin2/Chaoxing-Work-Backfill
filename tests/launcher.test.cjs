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
  return store;
}

const baseSettings = {
  delayMs: 1200,
  skipAnswered: true,
  dryRun: false,
  aiEndpoint: '',
  aiKey: '',
  aiModel: '',
  aiBatch: 12,
  enableDrag: true,
  rememberPanelPosition: true,
};

function callbacks(overrides = {}) {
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
    ...overrides,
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

function setup(settings = baseSettings, overrides = {}) {
  installStorage();
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 800;
  const document = createDocument('<div class="page"></div>');
  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const panel = new Panel(settings, callbacks(overrides));
  panel.mount();
  panel.close();
  const host = document.getElementById('chaoxing-work-backfill-root');
  const shadow = host.shadowRoot;
  return {
    panel,
    document,
    shadow,
    launcher: shadow.querySelector('[data-role="launcher"]'),
    panelElement: shadow.querySelector('[data-role="panel"]'),
  };
}

test('入口是个圆形浮标，默认只显示入口、不铺开面板', () => {
  const { launcher, panelElement } = setup();
  assert.equal(launcher.textContent.trim(), '填');
  assert.equal(launcher.getAttribute('title'), '答案回填（可拖动）');
  assert.equal(launcher.hidden, false);
  assert.equal(panelElement.dataset.open, 'false');
});

test('点浮标展开面板，展开后浮标隐藏', () => {
  const { launcher, panelElement } = setup();
  launcher.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(panelElement.dataset.open, 'true');
  assert.equal(launcher.hidden, true);
});

test('展开面板会通知外部刷新（用于顺手重扫）', () => {
  let opened = 0;
  const { launcher } = setup(baseSettings, { onOpen: () => (opened += 1) });
  launcher.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(opened, 1);
});

test('拖动浮标只移位、不展开面板', () => {
  const { launcher, panelElement } = setup();
  // linkedom 里 getBoundingClientRect 恒为 0，所以向右下拖，位移可直接读数
  launcher.dispatchEvent(pointerEvent('pointerdown', 100, 100));
  launcher.dispatchEvent(pointerEvent('pointermove', 200, 200));
  assert.equal(launcher.style.left, '100px');
  assert.equal(launcher.style.top, '100px');

  launcher.dispatchEvent(pointerEvent('pointerup', 200, 200));
  launcher.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(panelElement.dataset.open, 'false');
});

test('位移小于阈值（5px）当成点击，不算拖动', () => {
  const { launcher, panelElement } = setup();
  launcher.dispatchEvent(pointerEvent('pointerdown', 900, 700));
  launcher.dispatchEvent(pointerEvent('pointermove', 902, 701));
  assert.equal(launcher.style.left, '');
  launcher.dispatchEvent(pointerEvent('pointerup', 902, 701));
  launcher.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(panelElement.dataset.open, 'true');
});

test('浮标位置单独记忆，挂载时恢复', () => {
  setup();
  globalThis.localStorage.setItem('cwb:launcher-position', JSON.stringify({ left: 300, top: 400 }));

  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const document = createDocument('<div class="page"></div>');
  const panel = new Panel(baseSettings, callbacks());
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  const launcher = shadow.querySelector('[data-role="launcher"]');

  assert.equal(launcher.style.left, '300px');
  assert.equal(launcher.style.top, '400px');
  assert.equal(launcher.style.right, 'auto');
});

test('关掉拖动后，浮标按下不位移但仍可点开', () => {
  const { launcher, panelElement } = setup({ ...baseSettings, enableDrag: false });
  launcher.dispatchEvent(pointerEvent('pointerdown', 900, 700));
  launcher.dispatchEvent(pointerEvent('pointermove', 800, 600));
  assert.equal(launcher.style.left, '');

  launcher.dispatchEvent(pointerEvent('pointerup', 800, 600));
  launcher.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(panelElement.dataset.open, 'true');
});

test('关掉「记住面板位置」后，拖浮标不再写记录并清掉旧记录', () => {
  const { shadow, launcher } = setup();
  launcher.dispatchEvent(pointerEvent('pointerdown', 900, 700));
  launcher.dispatchEvent(pointerEvent('pointermove', 800, 600));
  launcher.dispatchEvent(pointerEvent('pointerup', 800, 600));
  assert.ok(globalThis.localStorage.getItem('cwb:launcher-position'));

  const remember = shadow.querySelector('[data-setting="rememberPanelPosition"]');
  remember.checked = false;
  remember.dispatchEvent(new Event('change', { bubbles: true }));

  launcher.dispatchEvent(pointerEvent('pointerdown', 800, 600));
  launcher.dispatchEvent(pointerEvent('pointermove', 700, 500));
  launcher.dispatchEvent(pointerEvent('pointerup', 700, 500));

  assert.equal(globalThis.localStorage.getItem('cwb:launcher-position'), null);
});
