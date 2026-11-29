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
  const document = createDocument('<div class="page"></div>');
  const { Panel } = require('../.tmp/test/src/ui/panel.js');
  const noop = () => undefined;
  const panel = new Panel(settings, {
    onParse: noop,
    onCopyPrompt: noop,
    onRunAi: noop,
    onStart: noop,
    onStop: noop,
    onSettingsChange: noop,
    onFile: noop,
    onOpen: noop,
    onExport: noop,
  });
  panel.mount();
  const shadow = document.getElementById('chaoxing-work-backfill-root').shadowRoot;
  return {
    panel,
    shadow,
    panelElement: shadow.querySelector('[data-role="panel"]'),
    settingsPage: shadow.querySelector('[data-role="settings"]'),
  };
}

function click(node) {
  node.dispatchEvent(new Event('click', { bubbles: true }));
}

test('标题栏右上角有设置按钮，点开切到设置页，返回键回主界面', () => {
  const { shadow, panelElement, settingsPage } = setup();
  const gear = shadow.querySelector('.cwb-header-actions [data-action="open-settings"]');
  assert.ok(gear, '标题栏缺少设置（齿轮）按钮');
  assert.ok(gear.querySelector('svg'), '设置按钮里应该是图形而不是文字');
  assert.equal(panelElement.dataset.view, 'main');
  assert.equal(settingsPage.dataset.open, 'false');

  click(gear);
  assert.equal(panelElement.dataset.view, 'settings');
  assert.equal(settingsPage.dataset.open, 'true');

  click(shadow.querySelector('[data-action="close-settings"]'));
  assert.equal(panelElement.dataset.view, 'main');
  assert.equal(settingsPage.dataset.open, 'false');
});

test('收起面板时回到主界面，下次展开不会停在上次的设置页', () => {
  const { shadow, panelElement } = setup();
  click(shadow.querySelector('[data-action="open-settings"]'));
  assert.equal(panelElement.dataset.view, 'settings');

  click(shadow.querySelector('[data-action="close"]'));
  assert.equal(panelElement.dataset.view, 'main', '收起后应重置视图');
});

test('回填设置整块搬进设置页：延时 / 跳过已答 / 仅预览 / 拖动 / 记住位置', () => {
  const { shadow, settingsPage } = setup();
  const names = [...settingsPage.querySelectorAll('[data-setting]')].map((node) => node.dataset.setting);
  assert.deepEqual(names.slice(0, 5), [
    'delaySeconds',
    'skipAnswered',
    'dryRun',
    'enableDrag',
    'rememberPanelPosition',
  ]);
  // 「拟人抖动」是只读展示，没有 data-setting
  assert.match(settingsPage.textContent, /拟人抖动/u);
});

test('设置页头部：返回是可点的文字按钮，页名降到次级', () => {
  const { settingsPage } = setup();
  const back = settingsPage.querySelector('[data-action="close-settings"]');
  assert.equal(back.tagName.toLowerCase(), 'button');
  assert.match(back.textContent, /返回/u, '返回按钮要有文字，不能只有一个箭头');

  const title = settingsPage.querySelector('.cwb-settings-title');
  assert.equal(title.textContent.trim(), '设置');
  // 页名不该再占「回填设置」这种大标题的位置
  assert.equal((settingsPage.textContent ?? '').includes('回填设置'), false);
});

test('四个可选项分组：回填两项、面板两项，各自带分组标题', () => {
  const { settingsPage } = setup();
  const titles = [...settingsPage.querySelectorAll('.cwb-group-title')].map((node) => node.textContent.trim());
  assert.deepEqual(titles, ['回填', '面板']);

  const groups = [...settingsPage.querySelectorAll('.cwb-settings-body')];
  const names = (group) => [...group.querySelectorAll('[data-setting]')].map((node) => node.dataset.setting);
  assert.deepEqual(names(groups[0]), ['delaySeconds', 'skipAnswered', 'dryRun']);
  assert.deepEqual(names(groups[1]), ['enableDrag', 'rememberPanelPosition']);
});

test('AI 分隔线不再写「仅这一项会联网」', () => {
  const { settingsPage } = setup();
  const text = settingsPage.textContent ?? '';
  assert.equal(text.includes('仅这一项会联网'), false);
  assert.match(text, /AI 直连接口/u);
});

test('主界面上不再有回填设置的内联折叠块', () => {
  const { shadow } = setup();
  const body = shadow.querySelector('.cwb-body');
  assert.equal(body.querySelector('[data-setting="delaySeconds"]'), null, '设置项不应留在主界面');
  assert.equal(body.querySelector('.cwb-details'), null, '旧的「回填设置」折叠条应已移除');
});

test('「重新扫描」「重置面板位置」已去掉', () => {
  const { shadow } = setup();
  assert.equal(shadow.querySelector('[data-action="scan"]'), null, '不应再有重新扫描按钮');
  assert.equal(shadow.querySelector('[data-action="reset-position"]'), null, '不应再有重置面板位置按钮');
  const text = shadow.querySelector('[data-role="panel"]').textContent ?? '';
  assert.equal(text.includes('重置面板位置'), false);
  assert.equal(text.includes('重新扫描'), false);
});

test('「导出答案」挪到「停止」右边', () => {
  const { shadow } = setup();
  const row = shadow.querySelector('[data-action="start"]').parentElement;
  const actions = [...row.querySelectorAll('[data-action]')].map((button) => button.dataset.action);
  assert.deepEqual(actions, ['start', 'stop', 'export-answers'], '三个按钮应同处一行且顺序为 开始 → 停止 → 导出');
  assert.match(row.querySelector('[data-action="export-answers"]').textContent, /导出答案/u);
  // 原先独占一行的小按钮容器已取消
  assert.equal(shadow.querySelector('.cwb-plan-foot'), null);
});

test('设置页在回填过程中也能打开（不被忙碌态禁用）', () => {
  const { panel, shadow } = setup();
  panel.setBusy('fill');
  assert.equal(shadow.querySelector('[data-action="open-settings"]').disabled, false);
  assert.equal(shadow.querySelector('[data-action="close"]').disabled, false);
  assert.equal(shadow.querySelector('[data-action="start"]').disabled, true);
});
