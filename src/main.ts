import { AppController } from './application/controller';
import { UI_HOST_ID } from './app-config';
import { hasQuestionContainers } from './extractors/scan';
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
 * 等页面把题目渲染出来再挂面板。
 *
 * 只在**真正有答题容器**的文档里挂：学习通一个页面常套三四层 iframe，每个 frame 都会
 * 跑一份脚本，若都挂面板会叠出好几块。少数页面的题目是异步渲染的，因此在 12 秒内
 * 轮询等待，超时后安静退出，不在课程页留下一个永远点不出东西的按钮。
 */
function bootWhenReady(attempt = 0): void {
  if (alreadyMounted()) return;
  if (hasQuestionContainers(document)) {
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
