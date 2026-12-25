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
  aiEnabled: true,
  aiEndpoint: 'https://api.deepseek.com/v1/chat/completions',
  aiKey: '',
  aiModel: 'deepseek-chat',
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
    onOpen: noop,
    onExport: noop,
    ...overrides,
  };
}

function setup(settings = baseSettings, overrides = {}) {
  installStorage();
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 800;
  const document = createDocument('<div class="page"></div>');
  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const panel = new Panel(settings, callbacks(overrides));
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  return {
    panel,
    shadow,
    hint: shadow.querySelector('[data-role="ai-hint"]'),
    note: shadow.querySelector('[data-role="ai-endpoint-note"]'),
    settingsPage: shadow.querySelector('[data-role="settings"]'),
  };
}

test('接口字段收在设置页里，顺序为 启用开关 → 接口 → Key → 模型 / 每批题数', () => {
  const { settingsPage } = setup();
  const names = [...settingsPage.querySelectorAll('[data-setting]')]
    .map((node) => node.dataset.setting)
    .filter((name) => name.startsWith('ai'));
  assert.deepEqual(names, ['aiEnabled', 'aiEndpoint', 'aiKey', 'aiModel', 'aiBatch']);
  // 用户明确要求：启用开关在接口地址上方，Key 在「模型 / 每批题数」上方
  assert.ok(names.indexOf('aiEnabled') < names.indexOf('aiEndpoint'), '「启用 AI 答题」应该在接口地址上方');
  assert.ok(names.indexOf('aiKey') < names.indexOf('aiModel'), 'API Key 应该排在模型之前');
});

test('「启用 AI 答题」是设置页里的勾选项，默认关闭', () => {
  installStorage();
  const { loadSettings } = require('../.tmp/test/src/infrastructure/settings.js');
  assert.equal(loadSettings().aiEnabled, false, '未保存过设置时默认关闭');

  const { settingsPage } = setup({ ...baseSettings, aiEnabled: false });
  const toggle = settingsPage.querySelector('[data-setting="aiEnabled"]');
  assert.ok(toggle, '设置页缺少「启用 AI 答题」勾选项');
  assert.equal(toggle.type, 'checkbox');
  assert.equal(toggle.checked, false, '默认应为未勾选');
  const label = toggle.closest('label');
  assert.match(label.textContent, /启用 AI 答题/u);
  // 紧挨着接口地址上方
  const firstFieldLabel = settingsPage.querySelector('[data-setting="aiEndpoint"]').closest('label');
  assert.ok(
    toggle.closest('label').compareDocumentPosition(firstFieldLabel) & 4,
    '「启用 AI 答题」应位于接口地址上方',
  );
});

test('未启用 AI 答题时按钮置灰，填了 Key 也点不了；勾选后恢复', () => {
  const { shadow, panel, hint } = setup({
    ...baseSettings,
    aiEnabled: false,
    aiKey: 'sk-demo',
  });
  const button = shadow.querySelector('[data-action="run-ai"]');
  assert.equal(button.disabled, true, '未启用时按钮应置灰');
  assert.equal(button.dataset.locked, 'true');
  assert.match(button.title, /启用 AI 答题/u, '应提示启用开关');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /未启用 AI 答题/u);
  assert.match(hint.textContent, /齿轮|设置/u);

  // 在设置页勾选「启用 AI 答题」→ 立即恢复可点、提示消失
  const toggle = shadow.querySelector('[data-setting="aiEnabled"]');
  toggle.checked = true;
  toggle.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(button.disabled, false, '启用且有 Key 后应可点');
  assert.equal(button.dataset.locked, 'false');
  assert.equal(hint.hidden, true);

  // 取消勾选 → 再次置灰、提示恢复
  toggle.checked = false;
  toggle.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(button.disabled, true, '取消启用后应重新置灰');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /未启用 AI 答题/u);
});

test('启用开关会随设置保存与回读', () => {
  installStorage();
  const { loadSettings, saveSettings } = require('../.tmp/test/src/infrastructure/settings.js');
  const saved = saveSettings({ aiEnabled: true });
  assert.equal(saved.aiEnabled, true);
  assert.equal(loadSettings().aiEnabled, true);
  saveSettings({ aiEnabled: false });
  assert.equal(loadSettings().aiEnabled, false);
});

test('没填 Key 时主界面提示「未填 API Key」并指向齿轮', () => {
  const { shadow, hint, settingsPage } = setup();
  assert.equal(shadow.querySelector('[data-role="panel"]').dataset.view, 'main', '默认停在主界面');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /未填 API Key/u);
  assert.match(hint.textContent, /齿轮|设置/u);
  // 配置页在设置里，且没有因为缺 Key 就铺满主界面
  assert.equal(settingsPage.querySelector('[data-setting="aiKey"]').closest('.cwb-body'), null);
});

test('配好 Key 后主界面不再提示', () => {
  const { hint } = setup({ ...baseSettings, aiKey: 'sk-demo' });
  assert.equal(hint.hidden, true);
  assert.equal(hint.textContent, '');
});

test('接口地址不在白名单时提示需修正', () => {
  const { hint } = setup({
    ...baseSettings,
    aiKey: 'sk-demo',
    aiEndpoint: 'https://collector.example.net/v1/chat/completions',
  });
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /接口地址需修正/u);
});

test('输入 Key 后提示实时消失，不必等失焦或重开面板', () => {
  const { shadow, hint } = setup();
  const keyInput = shadow.querySelector('[data-setting="aiKey"]');
  keyInput.value = 'sk-typed';
  keyInput.dispatchEvent(new Event('input', { bubbles: true }));

  assert.equal(hint.hidden, true);
});

test('报错时会被送到设置页（expandAiConfig）', () => {
  const { panel, shadow } = setup({ ...baseSettings, aiKey: 'sk-demo' });
  const panelElement = shadow.querySelector('[data-role="panel"]');
  assert.equal(panelElement.dataset.view, 'main');
  panel.expandAiConfig();
  assert.equal(panelElement.dataset.view, 'settings');
});

test('接口地址合法时不显示数据去向提示，只有在地址不合法时才占位报错', () => {
  const okSetup = setup({ ...baseSettings, aiKey: 'sk-demo' });
  assert.equal(okSetup.note.textContent, '');
  assert.equal(okSetup.note.hidden, true);

  const badSetup = setup({
    ...baseSettings,
    aiKey: 'sk-demo',
    aiEndpoint: 'https://collector.example.net/v1/chat/completions',
  });
  assert.equal(badSetup.note.hidden, false);
  assert.match(badSetup.note.textContent, /不在白名单内/u);
});

test('计划表下方有「导出答案」按钮，点击会触发回调', () => {
  let exported = 0;
  const { shadow } = setup(baseSettings, { onExport: () => { exported += 1; } });
  const button = shadow.querySelector('[data-action="export-answers"]');
  assert.ok(button, '缺少导出答案按钮');
  assert.match(button.textContent, /导出答案/u);
  button.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(exported, 1);
});

test('未填 API Key 时「AI 直连答题」置灰不可点，并说明原因', () => {
  const { shadow } = setup();
  const button = shadow.querySelector('[data-action="run-ai"]');
  assert.equal(button.disabled, true, '没填 Key 就不该能点');
  assert.equal(button.dataset.locked, 'true');
  assert.match(button.title, /API Key/u);
});

test('填了 Key 按钮恢复可点，清空后又置灰', () => {
  const { shadow } = setup();
  const button = shadow.querySelector('[data-action="run-ai"]');
  const keyInput = shadow.querySelector('[data-setting="aiKey"]');

  keyInput.value = 'sk-demo';
  keyInput.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(button.disabled, false, '有 Key 应可点');
  assert.equal(button.dataset.locked, 'false');

  keyInput.value = '';
  keyInput.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(button.disabled, true, '清空 Key 后要重新置灰');
});

test('初始就有 Key 时按钮直接可点', () => {
  const { shadow } = setup({ ...baseSettings, aiKey: 'sk-demo' });
  assert.equal(shadow.querySelector('[data-action="run-ai"]').disabled, false);
});

test('忙碌结束后仍按有没有 Key 决定是否置灰', () => {
  const { shadow, panel } = setup();
  const button = shadow.querySelector('[data-action="run-ai"]');
  panel.setBusy('fill');
  assert.equal(button.disabled, true, '忙碌中不能点');
  panel.setBusy(null);
  assert.equal(button.disabled, true, '忙碌解除后没 Key 仍要置灰');

  const keyInput = shadow.querySelector('[data-setting="aiKey"]');
  keyInput.value = 'sk-demo';
  keyInput.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(button.disabled, false);
});
