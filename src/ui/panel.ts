import { APP_NAME, APP_VERSION } from '../app-config';
import type { PlanStatus } from '../domain/types';
import type { PanelPosition, Settings } from '../domain/settings';
import {
  clearLauncherPosition,
  clearPanelPosition,
  loadLauncherPosition,
  loadPanelPosition,
  saveLauncherPosition,
  savePanelPosition,
} from '../infrastructure/settings';
import { AI_ALLOWED_HOSTS, checkAiEndpoint } from '../ai/hosts';
import { makeDraggable, type DragSession } from './drag';
import { PANEL_STYLES } from './styles';

export type StatusKind = 'neutral' | 'ok' | 'warn' | 'error';
export type BusyAction = 'scan' | 'parse' | 'ai' | 'fill' | null;

export interface PlanRow {
  readonly number: string;
  readonly kind: string;
  readonly answer: string;
  readonly status: PlanStatus;
  readonly note: string;
  /** 本次运行是否已成功写入页面（成功后格子填成主色） */
  readonly filled?: boolean;
}

export interface PanelCallbacks {
  readonly onParse: (text: string, source: string) => void;
  readonly onCopyPrompt: () => void;
  readonly onRunAi: () => void;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onSettingsChange: (settings: Settings) => void;
  readonly onFile: (file: File) => void;
  /** 面板被展开（用于刷新扫描结果） */
  readonly onOpen?: () => void;
  /** 导出当前答案 */
  readonly onExport?: () => void;
}

const STATUS_TEXT: Readonly<Record<PlanStatus, string>> = {
  ready: '待填',
  missing: '缺答案',
  unsupported: '不可填',
  'skip-filled': '已填',
};

function template(): string {
  return `
  <style>${PANEL_STYLES}</style>
  <button class="cwb-launcher" type="button" data-role="launcher" title="答案回填（可拖动）" aria-label="打开答案回填面板">填</button>
  <section class="cwb-panel" data-role="panel" data-open="false" data-view="main" role="dialog" aria-label="${APP_NAME}">
    <header class="cwb-header">
      <h2 class="cwb-title">学习通答案回填<span class="cwb-version">v${APP_VERSION}</span></h2>
      <div class="cwb-header-actions">
        <button class="cwb-icon" type="button" data-action="open-settings" title="设置" aria-label="设置">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="currentColor">
            <path d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42H9.12a.5.5 0 0 0-.5.42l-.36 2.54a7.03 7.03 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L1.72 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .61.22l2.39-.96a7.03 7.03 0 0 0 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.76a.5.5 0 0 0 .5-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96a.5.5 0 0 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64ZM12 15.5A3.5 3.5 0 1 1 15.5 12 3.5 3.5 0 0 1 12 15.5Z"/>
          </svg>
        </button>
        <button class="cwb-icon" type="button" data-action="close" title="收起">×</button>
      </div>
    </header>
    <div class="cwb-body">
      <div class="cwb-status" data-role="status" data-kind="neutral">正在扫描当前页面…</div>

      <div class="cwb-stats">
        <div class="cwb-stat"><b data-stat="total">0</b><span>题目</span></div>
        <div class="cwb-stat"><b data-stat="ready">0</b><span>待填</span></div>
        <div class="cwb-stat"><b data-stat="missing">0</b><span>缺答案</span></div>
        <div class="cwb-stat"><b data-stat="filled">0</b><span>已填</span></div>
      </div>

      <input class="cwb-file" data-role="file" type="file" accept=".json,.txt,.csv,.tsv,text/plain,application/json" hidden />
      <div class="cwb-dropzone" data-role="dropzone" data-state="idle">
        <textarea class="cwb-textarea" data-role="answer-text" spellcheck="false"
          placeholder="粘贴 AI 返回的答案：JSON 数组，或逐行「1. B」"></textarea>
        <div class="cwb-dropzone-hint" data-role="drop-hint">也支持把 .json / .txt / .csv 文件拖进来，效果和粘贴一样</div>
        <div class="cwb-dropzone-file" data-role="file-name" hidden></div>
      </div>
      <div class="cwb-row">
        <button class="cwb-button cwb-button-primary" type="button" data-action="parse">解析并预览</button>
        <button class="cwb-button" type="button" data-action="copy-prompt">复制 AI 提示词</button>
        <button class="cwb-button" type="button" data-action="pick-file">导入文件</button>
      </div>

      <!-- 另一条作答路径：不粘贴、直接让模型给出答案。会联网，所以单独分隔并注明；
           未在设置里勾选「启用 AI 答题」时整块不显示，避免把用不到的功能堆在主界面 -->
      <div data-role="ai-main" hidden>
        <div class="cwb-divider"><span>或者让 AI 直接作答（需联网）</span></div>

        <div class="cwb-row">
          <button class="cwb-button" type="button" data-action="run-ai">AI 直连答题</button>
        </div>
        <p class="cwb-note" data-role="ai-hint" data-kind="warn" hidden></p>
      </div>

      <div class="cwb-plans">
        <div class="cwb-plan-grid" data-role="plans">
          <div class="cwb-empty">还没有回填计划</div>
        </div>
      </div>

      <div class="cwb-row">
        <button class="cwb-button cwb-button-primary" type="button" data-action="start">开始回填</button>
        <button class="cwb-button cwb-button-danger" type="button" data-action="stop" disabled>停止</button>
        <button class="cwb-button" type="button" data-action="export-answers" title="把当前答案导出为 JSON，可再次导入">导出答案</button>
      </div>

      <div class="cwb-log" data-role="log">就绪。</div>
    </div>

    <!-- 设置：独立一页，由标题栏的齿轮切进来，避免把主流程挤长 -->
    <section class="cwb-settings" data-role="settings" data-open="false" aria-label="设置">
      <div class="cwb-settings-head">
        <button class="cwb-back" type="button" data-action="close-settings">← 返回</button>
        <span class="cwb-settings-title">设置</span>
      </div>

      <div class="cwb-settings-body">
        <p class="cwb-group-title">回填</p>
        <div class="cwb-grid2">
          <label class="cwb-field"><span>每题延时（秒）</span>
            <input class="cwb-input" data-setting="delaySeconds" type="number" min="0.2" max="20" step="0.1" />
          </label>
          <label class="cwb-field"><span>拟人抖动</span>
            <input class="cwb-input" type="text" value="±40%（固定）" disabled />
          </label>
        </div>
        <label class="cwb-check"><input data-setting="skipAnswered" type="checkbox" /><span>跳过已有作答的题目</span></label>
        <label class="cwb-check"><input data-setting="dryRun" type="checkbox" /><span>仅预览，不写入页面</span></label>
      </div>

      <div class="cwb-settings-body">
        <p class="cwb-group-title">面板</p>
        <label class="cwb-check"><input data-setting="enableDrag" type="checkbox" /><span>按住标题栏可拖动面板</span></label>
        <label class="cwb-check"><input data-setting="rememberPanelPosition" type="checkbox" /><span>记住面板位置</span></label>
      </div>

      <div class="cwb-divider"><span>AI 直连接口</span></div>

      <div class="cwb-settings-body">
        <label class="cwb-check"><input data-setting="aiEnabled" type="checkbox" /><span>启用 AI 答题</span></label>
        <!-- 不启用时接口参数也收起来：勾选后才展开，设置页只留一个开关 -->
        <div class="cwb-ai-fields" data-role="ai-fields" hidden>
        <label class="cwb-field"><span>接口地址（OpenAI 兼容）</span>
          <input class="cwb-input" data-setting="aiEndpoint" type="text" spellcheck="false" />
        </label>
        <label class="cwb-field"><span>API Key（存在本机浏览器）</span>
          <input class="cwb-input" data-setting="aiKey" type="password" spellcheck="false" placeholder="sk-..." />
        </label>
        <div class="cwb-grid2">
          <label class="cwb-field"><span>模型</span>
            <input class="cwb-input" data-setting="aiModel" type="text" spellcheck="false" />
          </label>
          <label class="cwb-field"><span>每批题数</span>
            <input class="cwb-input" data-setting="aiBatch" type="number" min="1" max="50" step="1" />
          </label>
        </div>
        <p class="cwb-note">每批题数：一次请求打包几道题。题多时调小，回答更短、不易被截断或超时；题少可直接填实际题数，一次发完。</p>
        <p class="cwb-note" data-role="ai-endpoint-note" data-kind="info"></p>
        </div>
      </div>
    </section>

    <div class="cwb-footer">本地扫描与回填；仅「AI 直连」会把本批题目发到你填的接口</div>
  </section>`;
}

/**
 * 控制面板。
 *
 * 只负责渲染与收集输入，不碰业务：扫描、解析、回填都由 controller 驱动，
 * 面板通过回调把动作抛出去。这样面板可以在 Node 里单独测（linkedom 支持
 * shadow DOM 的 querySelector），业务逻辑也能脱离 UI 测。
 */
export class Panel {
  private readonly host: HTMLDivElement;
  private readonly root: ShadowRoot;
  private readonly callbacks: PanelCallbacks;
  private initialSettings: Settings;
  private logLines: { text: string; kind: StatusKind }[] = [];
  private launcherDrag: DragSession | null = null;
  /** 当前忙碌态：没填 Key 的禁用要和「跑到一半不能点」叠加，两处得看到同一个值 */
  private busyAction: BusyAction = null;

  constructor(settings: Settings, callbacks: PanelCallbacks) {
    this.callbacks = callbacks;
    this.initialSettings = settings;
    this.host = document.createElement('div');
    this.host.id = 'chaoxing-work-backfill-root';
    // 有的学习通页面会把文档设成可编辑（designMode / 外层 contenteditable），
    // 那样面板里的按钮文字也会冒出文本插入符、甚至能被改动。
    // 显式声明「这块不可编辑」，并把浏览器翻译也挡在外面（翻译会替换文本节点）。
    this.host.setAttribute('contenteditable', 'false');
    this.host.setAttribute('spellcheck', 'false');
    this.host.setAttribute('translate', 'no');
    this.root = this.host.attachShadow({ mode: 'open' });
    this.root.innerHTML = template();
  }

  mount(): void {
    if (!this.host.isConnected) document.body.appendChild(this.host);
    this.syncSettings(this.initialSettings);
    this.bind();
    this.syncEnvironment();
    this.compensatePageZoom();
    this.bindDragging();
    this.bindLauncher();
    this.bindFileDrop();
    this.applyPosition(loadPanelPosition());
    this.applyLauncherPosition(loadLauncherPosition());
    // 少数宿主环境（无 DOM 的测试容器、部分沙箱代理）没有 window.addEventListener
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this.onViewportResize);
    }
  }

  /**
   * 抵消页面的 zoom。
   *
   * 学习通答题页给 body 设了 `zoom: 1.5`（还有别的页面用 1.25 / 1.33）。zoom 是
   * 逐层相乘的，在面板上写 `zoom: 1` 并不能抵掉祖先的 1.5，面板会被整体放大，
   * 结果就是窄屏上撑出屏幕、按钮被裁掉。这里量一个 100px 探针算出真实系数，
   * 再给宿主设置 1/系数，让面板回到 1:1；同时用 JS 定 max-height，
   * 因为 zoom 容器里的 100vh 同样不可靠。
   */
  private compensatePageZoom(): void {
    let ratio = 1;
    try {
      const probe = document.createElement('div');
      probe.style.cssText =
        'position:absolute;left:0;top:0;width:100px;height:100px;visibility:hidden;pointer-events:none;';
      document.body.appendChild(probe);
      const measured = probe.getBoundingClientRect().width;
      document.body.removeChild(probe);
      if (measured > 0) ratio = measured / 100;
    } catch {
      ratio = 1;
    }

    const usable = Number.isFinite(ratio) && ratio > 0.2 ? ratio : 1;
    this.host.style.zoom = Math.abs(usable - 1) > 0.01 ? String(1 / usable) : '';

    this.updatePanelMaxHeight();
  }

  /**
   * 面板高度上限。
   *
   * 默认是底部锚定（CSS bottom:96px），上方留 120px；一旦被拖动过就改成 top 定位，
   * 此时上限要跟着 top 算，否则内容一长、面板就会伸出屏幕底部够不到页脚。
   */
  private updatePanelMaxHeight(): void {
    const panel = this.root.querySelector<HTMLElement>('[data-role="panel"]');
    if (!panel) return;
    const viewportHeight = window.innerHeight || 800;
    const inlineTop = Number.parseFloat(panel.style.top);
    const reserved = Number.isFinite(inlineTop) ? inlineTop + 12 : 120;
    panel.style.maxHeight = `${Math.max(320, Math.round(viewportHeight - reserved))}px`;
  }

  /**
   * 同页可能同时装着「题目导出」脚本，它固定在右上角的竖排入口会盖住本面板。
   * 检测到它的宿主节点就把面板整体左移（纯 CSS 属性切换，不改布局逻辑）。
   */
  syncEnvironment(): void {
    const exportHost = document.getElementById('chaoxing-work-export-root');
    if (!exportHost) {
      this.host.removeAttribute('data-offset');
      return;
    }

    // 按导出脚本入口的真实位置让位：它的面板是 0 高度的宿主 div，直接量宿主没用，
    // 要量 shadow 里的启动按钮；拿不到就退回经验值 78px
    let offset = 104;
    try {
      const launcher =
        exportHost.shadowRoot?.querySelector<HTMLElement>('.cwe-launcher') ??
        exportHost.querySelector<HTMLElement>('.cwe-launcher');
      const rect = launcher?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        offset = (window.innerWidth || 0) - rect.left + 10;
      }
    } catch {
      offset = 104;
    }
    this.host.style.setProperty('--cwb-offset-right', `${Math.round(offset)}px`);
    this.host.setAttribute('data-offset', 'true');
  }

  destroy(): void {
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', this.onViewportResize);
    }
    this.host.remove();
  }

  /**
   * 按住标题栏拖动面板（移植自「题目导出」脚本）。
   *
   * 用 pointer events + pointer capture，拖到面板外也不丢事件；标题栏上的按钮被排除，
   * 否则点关闭会变成一次 0 距离拖动。松手才写 localStorage。
   */
  private bindDragging(): void {
    const panel = this.root.querySelector<HTMLElement>('[data-role="panel"]');
    const header = this.root.querySelector<HTMLElement>('.cwb-header');
    if (!panel || !header) return;

    makeDraggable({
      handle: header,
      target: panel,
      enabled: () => this.dragEnabled(),
      markDragging: true,
      onFinish: (position) => {
        if (this.rememberPositionEnabled()) savePanelPosition(position);
        else clearPanelPosition();
        this.updatePanelMaxHeight();
      },
    });
    this.syncDragCursor();
  }

  /**
   * 输入区同时是拖放区：拖入文件等于粘贴内容，只有「导入文件」按钮会拉起资源管理器。
   *
   * 原生 file input 的整块区域都能点开对话框，和「拖到这里」的预期冲突，
   * 所以把 input 藏起来当按钮的代理，dropzone 自己处理 drag 事件。
   * dragover 必须 preventDefault，否则浏览器会把文件当页面打开、直接跳出学习通；
   * 但只接管带 Files 的拖拽——拖一段选中的文字进来仍然交给浏览器插入。
   */
  private bindFileDrop(): void {
    const zone = this.root.querySelector<HTMLElement>('[data-role="dropzone"]');
    if (!zone) return;
    const hint = this.root.querySelector<HTMLElement>('[data-role="drop-hint"]');
    const idleHint = hint?.textContent ?? '';

    const hasFiles = (event: DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const highlight = (on: boolean): void => {
      zone.dataset.state = on ? 'over' : 'idle';
      // 悬停时把说明换成动作提示：用户不用猜松手会发生什么
      if (hint) hint.textContent = on ? '松手导入这个文件（等价于粘贴）' : idleHint;
    };

    for (const type of ['dragenter', 'dragover'] as const) {
      zone.addEventListener(type, (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        highlight(true);
      });
    }

    zone.addEventListener('dragleave', (event) => {
      // 移到子元素上也会触发 dragleave：relatedTarget 还在区域内就不复位
      const next = event.relatedTarget as Node | null;
      if (!next || !zone.contains(next)) highlight(false);
    });

    zone.addEventListener('drop', (event) => {
      // 文字/链接的拖放照旧交给 textarea 自己处理
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      highlight(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) this.acceptFile(file);
    });

    // 掉在面板其他地方（标题栏、表格、日志……）时，浏览器默认会直接打开这个文件，
    // 学习通页面会被替换掉、答题进度可能丢。这里拦下来并提示该往哪拖。
    // dropzone 自己的 drop 已经 stopPropagation，所以这里只会收到「没对准」的那些。
    this.host.addEventListener('dragover', (event) => {
      if (hasFiles(event)) event.preventDefault();
    });
    this.host.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      this.setStatus('把文件拖到「粘贴答案」的输入框里才会导入', 'warn');
    });
  }

  /** 选文件与拖文件共用的入口：先校验扩展名，再显示文件名并回调 */
  private acceptFile(file: File): void {
    if (!/\.(?:json|txt|csv|tsv)$/iu.test(file.name)) {
      this.setStatus(`不支持 ${file.name}：请用 .json / .txt / .csv 文件`, 'warn');
      return;
    }

    const label = this.root.querySelector<HTMLElement>('[data-role="file-name"]');
    if (label) {
      label.textContent = `已导入：${file.name}`;
      label.title = file.name;
      label.hidden = false;
    }
    this.callbacks.onFile(file);
  }

  /**
   * 入口浮标：点一下展开面板，按住拖走。
   *
   * 浮标本身是按钮，因此拖动有 5px 阈值——没超过阈值就交给 click 打开面板，
   * 超过了则置 `wasDragged`，由 click 拦截，避免「拖完顺手把面板也打开」。
   */
  private bindLauncher(): void {
    const launcher = this.root.querySelector<HTMLElement>('[data-role="launcher"]');
    if (!launcher) return;

    this.launcherDrag = makeDraggable({
      handle: launcher,
      target: launcher,
      enabled: () => this.dragEnabled(),
      threshold: 5,
      minVisibleY: launcher.offsetHeight || 44,
      onFinish: (position) => {
        if (this.rememberPositionEnabled()) saveLauncherPosition(position);
        else clearLauncherPosition();
      },
    });

    // 拖动后紧跟的 click 不应展开面板
    launcher.addEventListener(
      'click',
      (event) => {
        if (this.launcherDrag?.wasDragged()) {
          this.launcherDrag.reset();
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { capture: true },
    );
  }

  /** 恢复 / 清除面板位置；position 为 null 时回到默认的右上角锚点 */
  private applyPosition(position: PanelPosition | null): void {
    const panel = this.root.querySelector<HTMLElement>('[data-role="panel"]');
    if (!panel) return;

    if (!position || !this.rememberPositionEnabled()) {
      // bottom 也要清：拖动时被改成 auto，不清就回不到 CSS 的 bottom:96px 锚点
      for (const property of ['left', 'top', 'right', 'bottom']) panel.style.removeProperty(property);
      this.updatePanelMaxHeight();
      return;
    }

    // 关键：top 与 CSS 的 bottom:96px 同时存在时，height:auto 会被拉伸到两者之间，
    // 面板底部就出现一大片空白（拖动一次反而好了，因为拖动会清掉 bottom）。
    // 所以恢复位置必须显式把 bottom 设成 auto，让高度回到内容高度。
    const rectangle = panel.getBoundingClientRect();
    const width = rectangle.width || panel.offsetWidth || 440;
    const height = rectangle.height || panel.offsetHeight || 0;
    const left = Math.min(Math.max(0, position.left), Math.max(0, (window.innerWidth || 0) - width));
    const available = Math.max(0, (window.innerHeight || 0) - Math.min(height, window.innerHeight || 0));
    const top = Math.min(Math.max(0, position.top), available);
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    this.updatePanelMaxHeight();
  }

  /** 浮标位置：没有记录时回到 CSS 默认的右下角 */
  private applyLauncherPosition(position: PanelPosition | null): void {
    const launcher = this.root.querySelector<HTMLElement>('[data-role="launcher"]');
    if (!launcher) return;

    if (!position || !this.rememberPositionEnabled()) {
      launcher.style.removeProperty('left');
      launcher.style.removeProperty('top');
      launcher.style.removeProperty('right');
      launcher.style.removeProperty('bottom');
      return;
    }

    const size = launcher.offsetWidth || 44;
    const left = Math.min(Math.max(0, position.left), Math.max(0, (window.innerWidth || 0) - size));
    const top = Math.min(Math.max(0, position.top), Math.max(0, (window.innerHeight || 0) - size));
    launcher.style.left = `${Math.round(left)}px`;
    launcher.style.top = `${Math.round(top)}px`;
    launcher.style.right = 'auto';
    launcher.style.bottom = 'auto';
  }

  /**
   * 设置是独立一页，和主界面互斥：面板本体留着（header/footer 不动），只换中间内容。
   * 这样齿轮点进去看到的是完整设置页，返回键一键回到主流程。
   */
  openSettings(): void {
    this.attr('panel', 'data-view', 'settings');
    this.attr('settings', 'data-open', 'true');
  }

  closeSettings(): void {
    this.attr('panel', 'data-view', 'main');
    this.attr('settings', 'data-open', 'false');
  }

  private onViewportResize = (): void => {
    this.updatePanelMaxHeight();
    if (!this.rememberPositionEnabled()) return;
    this.applyPosition(loadPanelPosition());
    this.applyLauncherPosition(loadLauncherPosition());
  };

  private dragEnabled(): boolean {
    return this.root.querySelector<HTMLInputElement>('[data-setting="enableDrag"]')?.checked ?? true;
  }

  private rememberPositionEnabled(): boolean {
    return (
      this.root.querySelector<HTMLInputElement>('[data-setting="rememberPanelPosition"]')?.checked ?? true
    );
  }

  private syncDragCursor(): void {
    const header = this.root.querySelector<HTMLElement>('.cwb-header');
    header?.setAttribute('data-draggable', this.dragEnabled() ? 'true' : 'false');
  }

  open(): void {
    this.syncEnvironment();
    this.attr('panel', 'data-open', 'true');
    this.setLauncherVisible(false);
    this.callbacks.onOpen?.();
  }

  close(): void {
    this.attr('panel', 'data-open', 'false');
    // 收起时回到主界面：下次点浮标展开应该看到题目与按钮，而不是上次停在的设置页
    this.closeSettings();
    this.setLauncherVisible(true);
  }

  /** 用 property 而不是 hidden="false"：布尔属性只要存在就会被 [hidden] 命中 */
  private setLauncherVisible(visible: boolean): void {
    const launcher = this.root.querySelector<HTMLElement>('[data-role="launcher"]');
    if (launcher) launcher.hidden = !visible;
  }

  private attr(role: string, name: string, value: string): void {
    const element = this.root.querySelector<HTMLElement>(`[data-role="${role}"]`);
    element?.setAttribute(name, value);
  }

  private bind(): void {
    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const launcher = target.closest('[data-role="launcher"]');
      if (launcher) {
        this.open();
        return;
      }

      const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
      if (!action) return;
      switch (action) {
        case 'close':
          this.close();
          break;
        case 'open-settings':
          this.openSettings();
          break;
        case 'close-settings':
          this.closeSettings();
          break;
        case 'parse':
          this.callbacks.onParse(this.readText(), 'paste');
          break;
        case 'copy-prompt':
          this.callbacks.onCopyPrompt();
          break;
        case 'run-ai':
          this.callbacks.onRunAi();
          break;
        case 'start':
          this.callbacks.onStart();
          break;
        case 'stop':
          this.callbacks.onStop();
          break;
        case 'export-answers':
          this.callbacks.onExport?.();
          break;
        case 'pick-file':
          this.root.querySelector<HTMLInputElement>('[data-role="file"]')?.click();
          break;
        default:
          break;
      }
    });

    this.root.addEventListener('input', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target?.matches('[data-setting]')) return;
      if (target.matches('[data-setting="aiEndpoint"]')) this.syncAiEndpointNote();
      if (target.matches('[data-setting="aiEndpoint"], [data-setting="aiKey"], [data-setting="aiModel"], [data-setting="aiEnabled"]')) {
        this.syncAiHint();
        this.syncAiButton();
      }
    });

    this.root.addEventListener('change', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.matches('[data-role="file"]')) {
        const input = target as HTMLInputElement;
        const file = input.files?.[0];
        // 清空 value：否则再选「同一个文件」不会触发 change，用户会以为没反应
        input.value = '';
        if (file) this.acceptFile(file);
        return;
      }
      if (target.matches('[data-setting]')) {
        this.callbacks.onSettingsChange(this.readSettings());
        if (target.matches('[data-setting="enableDrag"]')) this.syncDragCursor();
        if (target.matches('[data-setting="rememberPanelPosition"]')) {
          this.applyPosition((target as HTMLInputElement).checked ? loadPanelPosition() : null);
        }
        if (target.matches('[data-setting="aiEnabled"]')) {
          this.syncAiVisibility();
          this.syncAiHint();
          this.syncAiButton();
        }
      }
    });
  }

  setStatus(text: string, kind: StatusKind = 'neutral'): void {
    const element = this.root.querySelector<HTMLElement>('[data-role="status"]');
    if (!element) return;
    element.textContent = text;
    element.dataset.kind = kind;
  }

  setStats(stats: { total: number; ready: number; missing: number; filled: number }): void {
    const write = (name: string, value: number): void => {
      const element = this.root.querySelector<HTMLElement>(`[data-stat="${name}"]`);
      if (element) element.textContent = String(value);
    };
    write('total', stats.total);
    write('ready', stats.ready);
    write('missing', stats.missing);
    write('filled', stats.filled);
  }

  /**
   * 回填状态区：一格一道题，颜色即状态。
   *
   * 题目一多，逐行表格在窄面板里要滚很久才能看出「哪几道没答案」；
   * 换成方阵后整卷一眼扫完，题型/答案/原因收进 title，需要细看时悬停即可。
   */
  renderPlans(rows: readonly PlanRow[], total: number): void {
    const list = this.root.querySelector<HTMLElement>('[data-role="plans"]');
    if (!list) return;
    if (rows.length === 0) {
      list.innerHTML = '<div class="cwb-empty">还没有回填计划</div>';
      return;
    }

    const visible = rows.slice(0, 200);
    const html = visible
      .map((row) => {
        const title = [
          `第 ${row.number} 题`,
          row.kind,
          row.answer || '空答案',
          STATUS_TEXT[row.status],
          row.note,
        ]
          .filter(Boolean)
          .join(' · ');
        const filled = row.filled ? ' data-filled="true"' : '';
        return `<span class="cwb-chip" data-status="${row.status}"${filled} title="${escapeHtml(title)}">${escapeHtml(row.number)}</span>`;
      })
      .join('');
    const more =
      total > visible.length ? `<div class="cwb-empty">还有 ${total - visible.length} 道未显示</div>` : '';
    list.innerHTML = html + more;
  }

  log(text: string, kind: StatusKind = 'neutral'): void {
    // 连续重复的同一行（例如刚挂载就展开面板触发了两次扫描）没有信息量，折叠掉
    const last = this.logLines[this.logLines.length - 1];
    if (last && last.text === text && last.kind === kind) return;
    this.logLines.push({ text, kind });
    if (this.logLines.length > 200) this.logLines = this.logLines.slice(-200);
    this.renderLog();
  }

  private renderLog(): void {
    const element = this.root.querySelector<HTMLElement>('[data-role="log"]');
    if (!element) return;
    element.innerHTML = this.logLines
      .map(({ text, kind }) => {
        const className = kind === 'ok' ? 'is-ok' : kind === 'error' ? 'is-err' : kind === 'warn' ? 'is-warn' : '';
        return className ? `<span class="${className}">${escapeHtml(text)}</span>` : escapeHtml(text);
      })
      .join('\n');
    // 只有真的超出高度才滚到底。差一两像素时强行设置 scrollTop 会让首行被切掉半个字，
    // 页面又带 zoom 的缩放下这半行还可能被画到框外，看着像面板上多了一条残影。
    if (element.scrollHeight > element.clientHeight + 1) element.scrollTop = element.scrollHeight;
    else element.scrollTop = 0;
  }

  setBusy(action: BusyAction): void {
    this.busyAction = action;
    const busy = action !== null;
    this.root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
      const name = button.dataset.action;
      if (name === 'stop') {
        button.disabled = !busy;
        return;
      }
      // 收起与设置入口任何时候都能点：跑到一半想改延时也拦不住
      if (name === 'close' || name === 'open-settings' || name === 'close-settings') return;
      // AI 直连需要「启用 AI 答题」已勾选且有 Key：任一不满足直接置灰，忙碌态解除后也不能顺手点亮
      if (name === 'run-ai') {
        button.disabled = busy || !this.readChecked('aiEnabled') || !this.readInput('aiKey');
        return;
      }
      button.disabled = busy;
    });
    if (action === 'fill') this.setStatus('正在逐题回填，可随时点「停止」…');
    if (action === 'ai') this.setStatus('正在请求大模型…');
  }

  readText(): string {
    return this.root.querySelector<HTMLTextAreaElement>('[data-role="answer-text"]')?.value ?? '';
  }

  writeText(text: string): void {
    const element = this.root.querySelector<HTMLTextAreaElement>('[data-role="answer-text"]');
    if (element) element.value = text;
  }

  readSettings(): Settings {
    const value = (name: string): string =>
      this.root.querySelector<HTMLInputElement>(`[data-setting="${name}"]`)?.value ?? '';
    const checked = (name: string): boolean =>
      this.root.querySelector<HTMLInputElement>(`[data-setting="${name}"]`)?.checked ?? false;
    const delaySeconds = Number.parseFloat(value('delaySeconds')) || 1.2;
    return {
      delayMs: Math.round(Math.min(20, Math.max(0.2, delaySeconds)) * 1000),
      skipAnswered: checked('skipAnswered'),
      dryRun: checked('dryRun'),
      aiEnabled: checked('aiEnabled'),
      aiEndpoint: value('aiEndpoint').trim(),
      aiKey: value('aiKey').trim(),
      aiModel: value('aiModel').trim(),
      aiBatch: Math.min(50, Math.max(1, Number.parseInt(value('aiBatch'), 10) || 12)),
      enableDrag: checked('enableDrag'),
      rememberPanelPosition: checked('rememberPanelPosition'),
    };
  }

  syncSettings(settings: Settings): void {
    this.initialSettings = settings;
    const setValue = (name: string, inputValue: string): void => {
      const element = this.root.querySelector<HTMLInputElement>(`[data-setting="${name}"]`);
      if (element) element.value = inputValue;
    };
    const setChecked = (name: string, checked: boolean): void => {
      const element = this.root.querySelector<HTMLInputElement>(`[data-setting="${name}"]`);
      if (element) element.checked = checked;
    };
    setValue('delaySeconds', (settings.delayMs / 1000).toFixed(1));
    setValue('aiEndpoint', settings.aiEndpoint);
    setValue('aiKey', settings.aiKey);
    setValue('aiModel', settings.aiModel);
    setValue('aiBatch', String(settings.aiBatch));
    setChecked('skipAnswered', settings.skipAnswered);
    setChecked('dryRun', settings.dryRun);
    setChecked('aiEnabled', settings.aiEnabled);
    setChecked('enableDrag', settings.enableDrag);
    setChecked('rememberPanelPosition', settings.rememberPanelPosition);
    this.syncDragCursor();
    this.syncAiEndpointNote();
    this.syncAiVisibility();
    this.syncAiHint();
    this.syncAiButton();
  }

  private readInput(name: string): string {
    return this.root.querySelector<HTMLInputElement>(`[data-setting="${name}"]`)?.value.trim() ?? '';
  }

  private readChecked(name: string): boolean {
    return this.root.querySelector<HTMLInputElement>(`[data-setting="${name}"]`)?.checked ?? false;
  }

  /**
   * AI 相关组件的显隐：没勾选「启用 AI 答题」时，主界面的 AI 直连区块（分隔线 + 按钮 + 提示）
   * 和设置页里的接口参数都不显示，只留一个启用开关；勾选后立即出现。
   */
  private syncAiVisibility(): void {
    const enabled = this.readChecked('aiEnabled');
    const main = this.root.querySelector<HTMLElement>('[data-role="ai-main"]');
    if (main) main.hidden = !enabled;
    const fields = this.root.querySelector<HTMLElement>('[data-role="ai-fields"]');
    if (fields) fields.hidden = !enabled;
  }

  /**
   * 主界面上「AI 直连答题」下面那行小字：配置齐了就不占位，缺什么才提示并指向齿轮。
   * 配置本身搬进设置页后，这里是唯一的「能不能直连」信号；先看是否启用，再看 Key 与接口地址。
   */
  private syncAiHint(): void {
    const hint = this.root.querySelector<HTMLElement>('[data-role="ai-hint"]');
    if (!hint) return;

    // 未启用时整块 AI 区块都不显示，提示自然也不该占内容
    if (!this.readChecked('aiEnabled')) {
      hint.textContent = '';
      hint.hidden = true;
      return;
    }

    const endpoint = checkAiEndpoint(this.readInput('aiEndpoint'));
    const missing = !this.readInput('aiKey')
      ? '未填 API Key'
      : endpoint.ok
        ? ''
        : endpoint.reason?.includes('还没有填写')
          ? '未填接口地址'
          : '接口地址需修正';

    if (!missing) {
      hint.textContent = '';
      hint.hidden = true;
      return;
    }
    hint.textContent = `${missing}，点右上角设置（齿轮）填写`;
    hint.hidden = false;
  }

  /** 控制器报错时把用户送到设置页：接口配置已经全都在那一页里 */
  expandAiConfig(): void {
    this.openSettings();
  }

  /**
   * 「AI 直连答题」的可用性：必须先在设置里勾选「启用 AI 答题」并填好 API Key，否则置灰。
   *
   * 两项缺一不可：避免用户只是配置了接口就误点发请求；直接把不可用和原因写在按钮上，
   * 配合下面那行提示文字，一眼就知道缺什么。忙碌态归 setBusy 管，这里只叠加配置条件。
   */
  private syncAiButton(): void {
    const button = this.root.querySelector<HTMLButtonElement>('[data-action="run-ai"]');
    if (!button) return;
    const enabled = this.readChecked('aiEnabled');
    const hasKey = Boolean(this.readInput('aiKey'));
    const locked = !enabled || !hasKey;
    button.dataset.locked = String(locked);
    button.title = !enabled
      ? '未启用 AI 答题：点右上角设置（齿轮）勾选「启用 AI 答题」'
      : !hasKey
        ? '未填 API Key：点右上角设置（齿轮）填写后再用'
        : '';
    button.disabled = locked || this.busyAction !== null;
  }

  /**
   * AI 直连的「数据去哪」提示。
   *
   * 审核与用户都会问同一件事：到底把什么发到了哪里。这里用当前输入实时回答，
   * 填了白名单外的域名就直接把拒绝原因摆在按钮上方，而不是等点了才报错。
   */
  private syncAiEndpointNote(): void {
    const note = this.root.querySelector<HTMLElement>('[data-role="ai-endpoint-note"]');
    if (!note) return;
    const endpoint = this.root.querySelector<HTMLInputElement>('[data-setting="aiEndpoint"]')?.value ?? '';
    const check = checkAiEndpoint(endpoint);
    // 正常时不显示说明（数据去向写在 README）；只有地址不合法才占位报错
    note.dataset.kind = check.ok ? 'info' : 'error';
    note.title = `允许的接口域名：${AI_ALLOWED_HOSTS.join('、')}`;
    note.textContent = check.ok ? '' : check.reason ?? '';
    note.hidden = check.ok;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}
