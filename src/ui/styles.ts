export const PANEL_STYLES = String.raw`
/* 变量必须定义在 :host 上：shadow 树里没有 .cwb 包裹元素，写在 .cwb 上等于没有 */
:host {
  all: initial;
  /* 学习通部分页面（含答题页）给 body 设了 zoom，不定死会把整块面板放大 1.5 倍 */
  zoom: 1;
  color-scheme: light;
  --bg: #ffffff;
  --bg-soft: #f6f7f9;
  --bg-code: #f2f3f5;
  --fg: #1f2328;
  --fg-dim: #61676e;
  --line: #e3e5e8;
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
  --accent-soft: #eaf0ff;
  --ok: #16794c;
  --warn: #8a4c06;
  --err: #b42318;
  /* 写在 --accent 上的文字色：深色主题的 accent 是浅蓝，白字会糊成一片，必须换深色 */
  --on-accent: #ffffff;
  --ok-bg: rgba(22, 121, 76, 0.12);
  --warn-bg: rgba(161, 88, 11, 0.14);
  --err-bg: rgba(180, 35, 24, 0.12);
  --ring: rgba(37, 99, 235, 0.28);
  --shadow: 0 12px 32px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  line-height: 1.5;
  color: var(--fg);
}

@media (prefers-color-scheme: dark) {
  :host {
    color-scheme: dark;
    --bg: #1c1e22;
    --bg-soft: #24272c;
    --bg-code: #2b2f35;
    --fg: #e8eaed;
    --fg-dim: #9aa1a9;
    --line: #333840;
    --accent: #6f9bff;
    --accent-hover: #4f84f5;
    --accent-soft: #22304d;
    --ok: #4ac487;
    --warn: #e0a44a;
    --err: #f27b70;
    --on-accent: #10182b;
    /* 深色下用「往本色调偏」的低透明底：直接拿浅色的深绿/深棕叠上去等于没底色 */
    --ok-bg: rgba(74, 196, 135, 0.16);
    --warn-bg: rgba(224, 164, 74, 0.16);
    --err-bg: rgba(242, 123, 112, 0.16);
    --ring: rgba(111, 155, 255, 0.5);
    --shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
  }
}

* { box-sizing: border-box; }
button, input, select, textarea { font: inherit; }

/* 入口：44px 圆形浮标，只占一个角；拖动时禁用选中 */
.cwb-launcher {
  position: fixed; right: 24px; bottom: 96px; z-index: 2147483000;
  width: 44px; height: 44px; padding: 0; border: none; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--accent); color: var(--on-accent); font-size: 15px; font-weight: 600;
  line-height: 1; cursor: pointer; touch-action: none; user-select: none;
  box-shadow: var(--shadow);
}
.cwb-launcher:hover { background: var(--accent-hover); }
.cwb-launcher:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.cwb-launcher[hidden] { display: none; }

/* 面板是界面，不是编辑器：除输入控件外，文字不可选中、不出现文本插入符。
   个别学习通页面会把文档设成可编辑，按钮上的文字会因此显示 caret。 */
:host { -webkit-user-modify: read-only; }
/* 界面上这些块不需要选中（计划区是题号方阵，也没有可抄的正文） */
.cwb-panel, .cwb-button, .cwb-stat, .cwb-status,
.cwb-note, .cwb-footer, .cwb-check, .cwb-back, .cwb-group-title,
.cwb-divider {
  user-select: none; -webkit-user-select: none;
  caret-color: transparent;
}

/* 两条作答路径之间的分隔：中间一句话，两侧细线，比裸分割线更能说明「二选一」 */
.cwb-divider {
  display: flex; align-items: center; gap: 8px;
  margin: 2px 0; color: var(--fg-dim); font-size: 11px;
}
.cwb-divider::before, .cwb-divider::after {
  content: ''; flex: 1; height: 1px; background: var(--line);
}

/* 页面的 div/button 全局样式优先级高于 :host，关键排版再钉一遍，
   避免被学习通的全局规则（字号、居中、行高）带偏 */
/* 注意别在这里写 color：.cwb-launcher 需要 --on-accent（主色上的字色），
   而这条规则的优先级和它相同、位置更靠后，会把白字改回正文色。面板的 color
   在自己的规则里已经设了。 */
.cwb-panel, .cwb-launcher {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  letter-spacing: normal;
}

/* 展开位置贴着浮标：右下角向上展开，点哪儿开哪儿，视觉上更连贯 */
.cwb-panel {
  position: fixed; top: auto; bottom: 96px; right: 24px; z-index: 2147483001;
  width: 440px; max-width: calc(100vw - 32px); max-height: calc(100vh - 110px);
  display: flex; flex-direction: column;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line);
  border-radius: 14px; box-shadow: var(--shadow); overflow: hidden;
}
.cwb-panel[data-open="false"] { display: none; }

/* 同页装了「题目导出」脚本时，它右上角的竖排入口会压住面板，整体左移让开 */
:host([data-offset="true"]) .cwb-panel { right: var(--cwb-offset-right, 78px); }

.cwb-header { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--line); }
/* 可拖动时标题栏给 move 光标并禁用触摸滚动，避免手机上拖拽变成滚页面 */
.cwb-header[data-draggable="true"] { cursor: move; touch-action: none; user-select: none; }
.cwb-header[data-draggable="true"] .cwb-icon { cursor: pointer; }
.cwb-panel[data-dragging="true"] { user-select: none; }
.cwb-title { margin: 0; font-size: 14px; font-weight: 650; }
.cwb-version { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--fg-dim); }
.cwb-header-actions { margin-left: auto; display: flex; gap: 6px; }
.cwb-icon {
  width: 26px; height: 26px; border: 1px solid var(--line); border-radius: 7px; background: var(--bg-soft);
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--fg-dim); cursor: pointer; font-size: 14px; line-height: 1; padding: 0;
}

/* min-height:0 是必需的：flex 子项默认 min-height:auto，会撑破 max-height，
   导致面板下半截（日志、按钮）被挤出可视区，body 的 overflow 也失效 */
.cwb-body { flex: 1 1 auto; min-height: 0; padding: 12px 14px 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; }
/* 子块不允许被压缩：矮窗口下若让它们各自缩，表格头会被压成一条缝；
   统一改成整块面板滚动 */
.cwb-body > * { flex: 0 0 auto; }

.cwb-status {
  display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: 9px;
  background: var(--bg-soft); color: var(--fg-dim); font-size: 12px;
}
.cwb-status[data-kind="ok"] { background: var(--ok-bg); color: var(--ok); }
.cwb-status[data-kind="warn"] { background: var(--warn-bg); color: var(--warn); }
.cwb-status[data-kind="error"] { background: var(--err-bg); color: var(--err); }

.cwb-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.cwb-stat { background: var(--bg-soft); border-radius: 9px; padding: 7px 8px; text-align: center; }
.cwb-stat b { display: block; font-size: 15px; font-weight: 650; }
.cwb-stat span { font-size: 11px; color: var(--fg-dim); }

.cwb-textarea {
  width: 100%; min-height: 92px; resize: vertical; padding: 8px 10px; border-radius: 9px;
  border: 1px solid var(--line); background: var(--bg-code); color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px;
}
.cwb-textarea:focus, .cwb-input:focus, .cwb-select:focus { outline: 2px solid var(--ring); border-color: var(--accent); }
/* 学习通部分页面禁用了选择文本，这里把输入区恢复回来，否则粘贴/选中都受影响。
   同时把 caret-color 显式改回自动：caret-color 会继承，面板上的 transparent 会
   一路传到输入框，结果能打字却看不见插入符。 */
.cwb-textarea, .cwb-input, .cwb-select, .cwb-log {
  user-select: text; -webkit-user-select: text; caret-color: auto;
}

.cwb-field { display: flex; flex-direction: column; gap: 4px; }
.cwb-field > span { font-size: 11px; color: var(--fg-dim); }
.cwb-input, .cwb-select {
  width: 100%; padding: 6px 9px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--bg-code); color: var(--fg); font-size: 12px; font-family: inherit;
}
/* 输入区同时是拖放区：外框用虚线说明「文件可以放这儿」，里面就是粘贴框。
   只有「导入文件」按钮会打开资源管理器，整块区域不接受点击，
   所以光标保持默认，避免看起来又像「整块都能点」 */
.cwb-dropzone {
  display: flex; flex-direction: column; gap: 5px;
  padding: 6px; border: 1px dashed var(--line); border-radius: 10px;
  background: var(--bg-soft); cursor: default;
  transition: border-color .15s ease, background .15s ease;
}
.cwb-dropzone[data-state="over"] { border-color: var(--accent); background: var(--accent-soft); }
/* 卡片底是 bg-soft，输入框退回面板底色才看得出是输入区。
   cursor 会被继承：拖放区的 default 若不管，输入框上就没有 I 型文本指针了 */
.cwb-dropzone .cwb-textarea { min-height: 86px; background: var(--bg); cursor: text; }
.cwb-dropzone-hint { padding: 0 3px; font-size: 11px; line-height: 1.4; color: var(--fg-dim); }
.cwb-dropzone[data-state="over"] .cwb-dropzone-hint { color: var(--accent); font-weight: 600; }
.cwb-dropzone-file {
  padding: 0 3px; font-size: 11px; color: var(--fg);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
/* 元素本身 display:flex，必须显式压掉 [hidden]，否则隐藏不掉 */
.cwb-dropzone-file[hidden] { display: none; }
/* 隐藏的文件选择器：只由「导入文件」按钮代理点击 */
.cwb-file { display: none; }

.cwb-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }

.cwb-row { display: flex; gap: 8px; }
.cwb-button {
  /* nowrap：面板被挤窄时宁可让按钮不等宽，也不要折成两行把整行撑高 */
  flex: 1; white-space: nowrap; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--line);
  background: var(--bg-soft); color: var(--fg); font-size: 12px; cursor: pointer;
}
.cwb-button:hover { border-color: var(--accent); }
.cwb-button-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.cwb-button-primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
.cwb-button-danger { background: transparent; border-color: var(--err); color: var(--err); }
.cwb-button[disabled] { opacity: .5; cursor: not-allowed; }
/* 主色/危险按钮禁用时统一退成中性灰：半透明的蓝/红会变成淡粉、淡蓝，
   看着像渲染错误，不如明确显示「不可用」 */
.cwb-button-primary[disabled], .cwb-button-danger[disabled] {
  opacity: 1; background: var(--bg-soft); border-color: var(--line); color: var(--fg-dim);
}

.cwb-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--fg-dim); }
/* 数据去向说明：正常是灰色小字，地址不合法时变成错误色 */
.cwb-note { margin: 0; font-size: 11px; line-height: 1.45; color: var(--fg-dim); }
.cwb-note[data-kind="error"] { color: var(--err); }
.cwb-note[data-kind="warn"] { color: var(--warn); }
/* 原生控件跟随主题：没这句深色下 select 展开可能是白底白字 */
.cwb-select option { background: var(--bg); color: var(--fg); }
.cwb-input[type="checkbox"], .cwb-check input { accent-color: var(--accent); }

.cwb-plans { border: 1px solid var(--line); border-radius: 9px; overflow: hidden; }
/* 回填状态方阵：一格一道题。
   刻意不用描边：25 道待填题如果每个都套一圈蓝框，整块会糊成一片网格线。
   改成安静底色 + 文字，只有「已填」才实心主色，进度一眼可见。
   宽高比 1:1、间距 4px，密到不松散、又留得下两位数题号。 */
.cwb-plan-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(30px, 1fr));
  gap: 4px; padding: 8px; max-height: 156px; overflow-y: auto;
}
.cwb-chip {
  aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 6px; background: var(--bg-soft); color: var(--fg);
  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
  cursor: default;
  transition: background-color .12s ease, color .12s ease, border-color .12s ease;
}
/* 缺答案：唯一用橙色的状态，扫一眼就能找到要补的地方 */
.cwb-chip[data-status="missing"] { border-color: var(--warn); background: var(--warn-bg); color: var(--warn); }
/* 不可填：虚线空格，表示「这题不归脚本管」 */
.cwb-chip[data-status="unsupported"] { border-style: dashed; background: transparent; color: var(--fg-dim); }
/* 跳过已答：灰底，和待填的白底区分 */
.cwb-chip[data-status="skip-filled"] { border-color: transparent; background: var(--bg-code); color: var(--fg-dim); }
/* 已成功写入：整格点亮，扫一眼就知道做到第几题了 */
.cwb-chip[data-filled="true"] { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.cwb-chip:hover { border-color: var(--accent); }
.cwb-plan-grid .cwb-empty { grid-column: 1 / -1; }
.cwb-empty { padding: 14px 10px; text-align: center; color: var(--fg-dim); font-size: 12px; }
/* 回填设置：和主界面互斥的一页，占满中间区域，自己滚动 */
.cwb-settings {
  display: none; flex: 1 1 auto; min-height: 0; overflow-y: auto;
  flex-direction: column; gap: 10px; padding: 12px 14px 14px;
}
.cwb-settings[data-open="true"] { display: flex; }
/* 设置页打开时主界面隐藏：两页不能同时出现，否则 panel 高度会跳 */
.cwb-panel[data-view="settings"] .cwb-body { display: none; }
.cwb-settings > * { flex: 0 0 auto; }
.cwb-settings-head { display: flex; align-items: center; gap: 8px; }
/* 返回做成有文字、有边框的按钮：纯箭头在深色/浅色下都太容易被忽略 */
.cwb-back {
  display: inline-flex; align-items: center;
  padding: 4px 10px; border: 1px solid var(--line); border-radius: 7px;
  background: var(--bg-soft); color: var(--fg); font-size: 12px; cursor: pointer;
}
.cwb-back:hover { border-color: var(--accent); color: var(--accent); }
/* 页名只做定位，不跟主面板标题抢：小号、次级色 */
.cwb-settings-title { font-size: 12px; font-weight: 500; color: var(--fg-dim); }
.cwb-settings-body { display: flex; flex-direction: column; gap: 9px; }
/* 未启用 AI 答题时，主界面的 AI 区块与设置页的接口参数都整块收起 */
[data-role="ai-main"][hidden], .cwb-ai-fields[hidden] { display: none; }
.cwb-ai-fields { display: flex; flex-direction: column; gap: 9px; }
/* 分组小标题：把「延时/跳过已答」和「拖动/位置」这类不同性质的东西分开 */
.cwb-group-title { margin: 2px 0 -1px; font-size: 11px; font-weight: 650; color: var(--fg-dim); }

.cwb-log {
  max-height: 96px; overflow-y: auto; padding: 7px 9px; border-radius: 9px;
  background: var(--bg-code); color: var(--fg-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px;
  white-space: pre-wrap; word-break: break-all;
}
.cwb-log .is-ok { color: var(--ok); }
.cwb-log .is-err { color: var(--err); }
.cwb-log .is-warn { color: var(--warn); }

/* 页脚放在滚动区外：跟着正文滚会被裁掉半行，而这句恰好是隐私说明，必须完整可见 */
.cwb-footer {
  flex: 0 0 auto; padding: 7px 14px; border-top: 1px solid var(--line);
  background: var(--bg-soft); font-size: 11px; line-height: 1.4;
  color: var(--fg-dim); text-align: center;
}
`;
