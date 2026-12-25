import { AppController } from './application/controller';
import { UI_HOST_ID } from './app-config';
import { hasQuestionContainers, hasQuestionContainersAnywhere, isStudyShell } from './extractors/scan';
import { loadSettings } from './infrastructure/settings';
import { Panel, type PanelCallbacks } from './ui/panel';

const MAX_WAIT_ROUNDS = 24;
const WAIT_INTERVAL_MS = 500;

/** 同一个页面里脚本可能被注入两次（管理器 + 手动执行），用宿主 id 去重 */
function alreadyMounted(): boolean {
  return document.getElementById(UI_HOST_ID) !== null;
}

function mount(): void {
  if (alreadyMounted()) return;

  let controller: AppController | null = null;
  const callbacks: PanelCallbacks = {
    onParse: (text, source) => controller?.parseText(text, source),
    onCopyPrompt: () => void controller?.copyPrompt(),
    onRunAi: () => void controller?.runAi(),
    onStart: () => controller?.startFill(),
    onStop: () => controller?.stop(),
    onSettingsChange: (settings) => controller?.updateSettings(settings),
    onFile: (file) => void controller?.handleFile(file),
    onOpen: () => controller?.onPanelOpen(),
    onExport: () => void controller?.exportAnswers(),
  };

  const panel = new Panel(loadSettings(), callbacks);
  controller = new AppController(panel);
  controller.start();
  // 默认只留入口浮标，不再一进页面就铺开面板
  panel.close();
}

/**
 * 面板只挂一份：最外层能被脚本控制的窗口。
 *
 * 学习通的章节练习 / 章节测验是「学生学习页 → 知识卡片页 → 模块壳 → 答题页」四层
 * iframe，每个同源 frame 都会跑一份脚本。如果各层各挂一个入口会叠出好几块，而且内层
 * 面板看不到外层任务卡，所以统一由顶层窗口挂载、跨同源 iframe 扫描与回填；同源子帧
 * 这里直接退出。若是被跨域站点 iframe 嵌入（读不到顶层文档），自己就当顶层。
 */
function isOutermostReachableWindow(): boolean {
  try {
    const self = window.self;
    const top = window.top;
    if (!top || !self || self === top) return true;
    try {
      void top.document;
      return false;
    } catch {
      return true;
    }
  } catch {
    return true;
  }
}

/**
 * 该不该挂面板：
 * 1. 当前文档就有答题容器（普通作业 / 考试页）；
 * 2. 同源子 iframe 里有答题容器（章节练习 / 测验停在题目卡上）；
 * 3. 是学生学习页 / 知识卡片页（`#coursetree`、任务卡栏）：题目可能还没加载，也要给入口。
 */
function shouldMount(): boolean {
  if (hasQuestionContainers(document) || hasQuestionContainersAnywhere(document)) return true;
  return isStudyShell(document);
}

/**
 * 等页面把题目渲染出来再挂面板。
 *
 * 少数页面的题目是异步渲染的，因此在 12 秒内轮询等待，超时后安静退出，不在课程页留下
 * 一个永远点不出东西的按钮。
 */
function bootWhenReady(attempt = 0): void {
  if (alreadyMounted()) return;
  if (!isOutermostReachableWindow()) return;
  if (shouldMount()) {
    mount();
    return;
  }
  if (attempt >= MAX_WAIT_ROUNDS) return;
  setTimeout(() => bootWhenReady(attempt + 1), WAIT_INTERVAL_MS);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => bootWhenReady(), { once: true });
} else {
  bootWhenReady();
}
