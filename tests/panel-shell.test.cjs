const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('./dom-setup.cjs');
const { PANEL_STYLES } = require('../.tmp/test/src/ui/styles.js');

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

function mountPanel() {
  installStorage();
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 800;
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
    onFile: noop,
    onOpen: noop,
    onExport: noop,
  });
  panel.mount();
  return { document, host: document.getElementById('chaoxing-work-backfill-root') };
}

test('宿主节点声明不可编辑：避免页面开着 designMode 时按钮文字出现插入符', () => {
  const { host } = mountPanel();
  assert.equal(host.getAttribute('contenteditable'), 'false');
  assert.equal(host.getAttribute('spellcheck'), 'false');
  // 浏览器翻译会替换文本节点，也可能让文字变得可选可编辑
  assert.equal(host.getAttribute('translate'), 'no');
});

test('样式把面板钉成只读，并且按钮/标签不出插入符', () => {
  assert.match(PANEL_STYLES, /:host \{ -webkit-user-modify: read-only; \}/u);
  assert.match(PANEL_STYLES, /caret-color: transparent/u);
  // 按钮、状态条、分隔线等界面文字不该被选中
  const rule = PANEL_STYLES.slice(PANEL_STYLES.indexOf('.cwb-panel, .cwb-button'));
  assert.match(rule, /\.cwb-divider/u);
  assert.match(rule, /user-select: none/u);
});

test('输入控件仍然可以选中和编辑', () => {
  assert.match(PANEL_STYLES, /\.cwb-textarea, \.cwb-input, \.cwb-select, \.cwb-log \{[^}]*user-select: text/u);
});

test('输入区保留文本指针与插入符：不被面板的 none / transparent 继承污染', () => {
  // caret-color 与 cursor 都会继承，面板上写了 transparent / default 必须在这里改回来
  assert.match(PANEL_STYLES, /caret-color: auto/u);
  assert.match(PANEL_STYLES, /\.cwb-dropzone \.cwb-textarea \{[^}]*cursor: text/u);
});
