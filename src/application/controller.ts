import type { AnswerBank, FillPlan } from '../domain/types';
import { QUESTION_KIND_LABELS } from '../domain/types';
import type { Settings } from '../domain/settings';
import { parseAnswerText } from '../answers/parse';
import { buildAnswerExport, exportFileName, serializeAnswerExport } from '../answers/export';
import { buildPlans, summarizePlans } from '../answers/match';
import { buildClipboardPrompt } from '../answers/prompt';
import { fetchAiAnswers } from '../ai/client';
import {
  isStudyShell,
  scanAllFrames,
  type MultiFrameScanResult,
} from '../extractors/scan';
import { activateQuestionTab } from '../extractors/task-tabs';
import { buildReviewAnswerText, readReviewAnswers } from '../extractors/review';
import { runPlans } from '../fill/engine';
import { savePageWork } from '../fill/dom-actions';
import { copyText } from '../infrastructure/clipboard';
import { downloadText } from '../infrastructure/download';
import { loadSettings, saveSettings } from '../infrastructure/settings';
import type { Panel, PlanRow } from '../ui/panel';
import { sleep } from '../utils/async';
import { truncate } from '../utils/text';

// 切到题目任务卡后，答题 iframe 是异步加载 + 分批渲染的，最多等这么久
const QUESTION_LOAD_TIMEOUT_MS = 9_000;
// 解析页检测轮询间隔：题目 iframe 异步加载、重做/切章节也是局部刷新，用轻量轮询兜住
const REVIEW_WATCH_INTERVAL_MS = 1_000;

function planRow(plan: FillPlan, filled: boolean): PlanRow {
  const { target } = plan;
  // 判断题显示「正确/错误」比显示 A/B 直观：页面上本来就是这两个词
  const judgeText =
    target.kind === 'judge' && plan.keys.length === 1
      ? target.options.find((option) => option.key === plan.keys[0])?.text
      : '';
  const answer =
    target.kind === 'blank'
      ? plan.values.filter(Boolean).join('｜')
      : target.kind === 'essay'
        ? plan.text
        : judgeText || plan.keys.join('');
  return {
    number: target.number === null ? '?' : String(target.number),
    kind: QUESTION_KIND_LABELS[target.kind],
    answer: truncate(answer || (plan.answer?.answer ?? ''), 26),
    status: plan.status,
    note: plan.note,
    filled,
  };
}

/**
 * 应用编排：扫描 → 解析答案 → 生成计划 → 执行回填。
 *
 * 面板只发动作、不做判断；所有状态（当前题目、题库、计划、运行标记）都收在这里，
 * 避免「面板以为在跑、实际已停」这类双份状态不同步的问题。
 */
export class AppController {
  private readonly panel: Panel;
  private settings: Settings;
  private scan: MultiFrameScanResult = { targets: [], title: '', pageKind: 'unknown', frame: null };
  private bank: AnswerBank | null = null;
  private plans: FillPlan[] = [];
  private running = false;
  private stopRequested = false;
  /**
   * 本次运行已成功写入的题目，按 target.id 记。
   *
   * 用 id 而不是计划对象：改设置会重建计划（buildPlans 产出新对象），
   * 用对象身份记会让「已填」在重建后凭空消失。
   */
  private filledIds = new Set<string>();
  /** 上一次自动填进粘贴区的解析页答案文本：用于判断用户有没有手工改过输入框 */
  private autoAnswerText = '';
  private reviewTimer: number | null = null;

  constructor(panel: Panel, settings?: Settings) {
    this.panel = panel;
    this.settings = settings ?? loadSettings();
  }

  start(): void {
    this.panel.mount();
    this.rescan();
    this.panel.log(`页面：${this.scan.title || '未识别标题'}（${this.scan.targets.length} 道题）`);
    if (this.scan.targets.length === 0) {
      this.panel.setStatus(
        isStudyShell(document)
          ? '学习页面：题目还没加载。点开面板、点「复制 AI 提示词」或粘贴答案时，会自动切到题目任务卡并等待题目出现'
          : '当前页面没有识别到可作答的题目；请确认已进入作业/考试/章节测验的答题页',
        'warn',
      );
    }
    this.startReviewWatch();
  }

  /**
   * 解析页（章节练习 / 章节测验已完成后的答卷详情）自动提取正确答案到粘贴区。
   *
   * 用户要「重做」刷分时，页面会清空所有选项；先趁解析页还在，把页面上写着的
   * 「正确答案」原样存进粘贴区，重做后点「开始回填」即可。用轮询而不是只在挂载时
   * 扫一次：题目 iframe 是懒加载的，重做 / 切章节也会换掉内层文档。
   */
  private startReviewWatch(): void {
    if (this.reviewTimer !== null) return;
    if (typeof setInterval !== 'function') return;
    const timer = setInterval(() => this.syncReviewAnswers(), REVIEW_WATCH_INTERVAL_MS) as unknown as {
      unref?: () => void;
    };
    // Node 单测 / e2e 里 Node 的定时器会拖住进程退出，浏览器里没有 unref
    timer.unref?.();
    this.reviewTimer = timer as unknown as number;
  }

  /**
   * 扫描解析页并把正确答案写进「粘贴答案」输入框。
   *
   * 只在以下情况写：输入框为空，或内容仍是上次自动填入的文本（用户没改过）。
   * 用户手工粘贴 / 编辑的内容绝不被覆盖；普通答题页 / 重做页扫描不到「正确答案」
   * 时直接返回，清空后的粘贴区保留上一次自动填入的答案。
   */
  private syncReviewAnswers = (): void => {
    const result = readReviewAnswers(document);
    if (result.answers.length === 0) return;

    const current = this.panel.readText();
    if (current.trim() && current !== this.autoAnswerText) return;

    const text = buildReviewAnswerText(result, result.title || this.scan.title);
    if (text === this.autoAnswerText) return;
    this.autoAnswerText = text;
    this.panel.writeText(text);

    const missing = Math.max(0, result.total - result.answers.length);
    this.panel.setStatus(
      `解析页：已自动读取 ${result.answers.length} 道正确答案放进答案粘贴区${
        missing > 0 ? `（另有 ${missing} 道没找到正确答案）` : ''
      }；点页面上的「重做」后再点「开始回填」即可`,
      'ok',
    );
    this.panel.log(`解析页：自动读取正确答案 ${result.answers.length} 道并填入粘贴区`, 'ok');
  };

  /** 面板被展开时调用：还没生成过计划就顺手扫一遍，避免看到空面板 */
  onPanelOpen = (): void => {
    // 启动时已经扫过一次，展开面板不该再扫一遍（日志会出现两条一模一样的
    // 「重新扫描完成」）。只有当初一题都没扫到时才补扫一次，应对页面加载较慢的情况。
    if (this.scan.targets.length > 0) return;
    if (!isStudyShell(document)) {
      this.rescan();
      return;
    }
    // 章节练习 / 测验页：默认可能停在「视频」卡，题目 iframe 还没加载 —— 自动点开题目卡
    void this.ensureQuestionsLoaded().then((ok) => {
      if (ok) {
        this.rescan();
        return;
      }
      if (this.scan.targets.length === 0) {
        this.panel.setStatus(
          '没有等到题目：当前章节可能只有视频 / 文档，或任务卡里没有「章节练习 / 测验 / 作业」',
          'warn',
        );
      }
    });
  };

  /**
   * 等题目出现：章节练习 / 测验的任务卡是懒加载的，停在「视频」卡时页面里根本没有答题 iframe
   * （真实地址只在 `_src` 上）。先扫一次；没有题目就把题目类任务卡点开，再轮询等答题页渲染出题目。
   */
  private async ensureQuestionsLoaded(timeoutMs = QUESTION_LOAD_TIMEOUT_MS): Promise<boolean> {
    this.scan = scanAllFrames(document);
    if (this.scan.targets.length > 0) return true;

    const state = activateQuestionTab(document);
    if (state === 'missing') return false;
    this.panel.log(
      state === 'switched' ? '任务卡不在题目上，已点开题目任务卡，等待题目加载…' : '等待题目任务卡加载…',
    );

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(300);
      const next = scanAllFrames(document);
      if (next.targets.length > 0) {
        this.scan = next;
        return true;
      }
    }
    return false;
  }

  rescan = (): void => {
    this.scan = scanAllFrames(document);
    this.panel.syncEnvironment();
    this.filledIds.clear();
    if (this.bank) this.rebuildPlans(false);
    else this.updateStats();
    const { targets } = this.scan;
    const fillable = targets.filter((target) => target.fillable).length;
    if (targets.length > 0) {
      this.panel.setStatus(
        fillable > 0
          ? `已识别 ${targets.length} 道题，其中 ${fillable} 道可回填${this.settings.dryRun ? '（仅预览模式）' : ''}`
          : `识别到 ${targets.length} 道题，但没有可写入的作答控件：这多半是已批阅/预览视图，请回到答题页再试`,
        fillable > 0 ? 'ok' : 'warn',
      );
    }
    this.panel.log(`重新扫描完成：${targets.length} 道题，可回填 ${fillable} 道`);
    this.syncReviewAnswers();
  };

  parseText = (text: string, source: string, autoStart = false): void => {
    // 每次解析都重扫一遍：切章节是 AJAX 局部刷新（URL 不变、脚本不重跑），
    // 旧 scan 里的题目容器可能已经被销毁
    this.scan = scanAllFrames(document);
    if (this.scan.targets.length > 0) {
      // 已经能看到题目：同步走完，点击「解析并预览」立刻出结果
      this.applyParsedText(text, source, autoStart);
      return;
    }
    void this.ensureQuestionsLoaded().then((ok) => {
      if (!ok || this.scan.targets.length === 0) {
        this.panel.setStatus(
          isStudyShell(document)
            ? '当前章节没有找到题目：请确认任务卡里有「练习 / 测验 / 作业」并能打开'
            : '当前页面没有识别到题目，无法生成回填计划',
          'error',
        );
        return;
      }
      this.applyParsedText(text, source, autoStart);
    });
  };

  private applyParsedText(text: string, source: string, autoStart: boolean): void {
    const bank = parseAnswerText(text, { source });
    if (bank.items.length === 0) {
      // 把第一个具体原因顶到状态栏：只说「请检查格式」，用户不知道该改哪里
      const reason =
        bank.warnings.find((warning) => warning.startsWith('JSON 解析失败')) ?? bank.warnings[0] ?? '';
      this.panel.setStatus(
        reason ? `没有解析出答案：${reason.slice(0, 80)}` : '没有从内容里解析出答案，请检查格式',
        'error',
      );
      for (const warning of bank.warnings.slice(0, 5)) this.panel.log(warning, 'warn');
      return;
    }
    this.bank = bank;
    this.panel.log(`解析到 ${bank.items.length} 条答案（来源：${source}）`, 'ok');
    for (const warning of bank.warnings.slice(0, 5)) this.panel.log(warning, 'warn');
    this.rebuildPlans(true);
    if (autoStart) void this.runFill();
  };

  /**
   * 导出当前计划里的答案。
   *
   * 只导「有答案」的题，格式与 README 约定的 JSON 一致（`{ title, answers: [] }`），
   * 导出的文件可以直接用「导入文件」再读回来。浏览器不支持下载时退回复制到剪贴板。
   */
  exportAnswers = async (): Promise<void> => {
    const data = buildAnswerExport(this.plans, this.scan.title);
    if (!data) {
      this.panel.setStatus('没有可导出的答案：先解析答案或完成一次 AI 直连', 'warn');
      return;
    }

    const text = serializeAnswerExport(data);
    const name = exportFileName(data.title);
    if (downloadText(name, text)) {
      this.panel.setStatus(`已导出 ${data.answers.length} 条答案：${name}`, 'ok');
      this.panel.log(`导出答案 ${data.answers.length} 条 → ${name}`, 'ok');
      return;
    }

    const copied = await copyText(text);
    this.panel.setStatus(
      copied ? '当前环境不支持下载，已把答案 JSON 复制到剪贴板' : '导出失败：请点「复制 AI 提示词」旁的文本框手动复制',
      copied ? 'warn' : 'error',
    );
  };

  copyPrompt = async (): Promise<void> => {
    const ready = this.scan.targets.some((target) => target.fillable);
    if (!ready && (await this.ensureQuestionsLoaded())) this.rescan();
    const targets = this.scan.targets.filter((target) => target.fillable);
    if (targets.length === 0) {
      this.panel.setStatus('当前页面没有可作答的题目，无法生成提示词', 'warn');
      return;
    }
    const prompt = buildClipboardPrompt(targets);
    const ok = await copyText(prompt);
    if (ok) {
      this.panel.setStatus(`已复制 ${targets.length} 道题的提示词，粘贴给任意大模型再把 JSON 贴回来`, 'ok');
      this.panel.log(`提示词已复制（${prompt.length} 字）`, 'ok');
    } else {
      this.panel.setStatus('复制失败，请手动选中文本复制', 'error');
      this.panel.writeText(prompt);
    }
  };

  runAi = async (): Promise<void> => {
    if (this.running) return;
    if (!this.scan.targets.length) {
      if (await this.ensureQuestionsLoaded()) this.rescan();
    }
    const targets = this.scan.targets.filter((target) => target.fillable);
    if (targets.length === 0) {
      this.panel.setStatus('当前页面没有可作答的题目', 'warn');
      return;
    }
    if (!this.settings.aiEnabled) {
      this.panel.expandAiConfig();
      this.panel.setStatus('请先在设置里勾选「启用 AI 答题」', 'error');
      return;
    }
    if (!this.settings.aiKey.trim()) {
      this.panel.expandAiConfig();
      this.panel.setStatus('请先在「AI 直连」里填写 API Key', 'error');
      return;
    }

    this.running = true;
    this.stopRequested = false;
    this.panel.setBusy('ai');
    try {
      const { bank, errors } = await fetchAiAnswers(
        {
          endpoint: this.settings.aiEndpoint,
          apiKey: this.settings.aiKey,
          model: this.settings.aiModel,
          batchSize: this.settings.aiBatch,
        },
        targets,
        {
          onProgress: (message) => this.panel.log(message),
          shouldStop: () => this.stopRequested,
        },
      );
      for (const error of errors) this.panel.log(error, 'error');
      if (bank.items.length === 0) {
        this.panel.setStatus('AI 没有返回可用答案，请检查接口与 Key', 'error');
        return;
      }
      this.bank = bank;
      this.panel.log(`AI 返回 ${bank.items.length} 条答案`, 'ok');
      this.rebuildPlans(true);
    } catch (error) {
      // 地址不在白名单、Key 为空等都在发请求前抛错，必须显示出来，
      // 否则按钮点了像没反应；同时把配置区展开，指向该改的地方
      const message = error instanceof Error ? error.message : String(error);
      this.panel.expandAiConfig();
      this.panel.setStatus(`AI 请求没有发出：${message}`, 'error');
      this.panel.log(`AI 请求没有发出：${message}`, 'error');
      return;
    } finally {
      this.running = false;
      this.panel.setBusy(null);
    }

    if (this.plans.some((plan) => plan.status === 'ready')) await this.runFill();
  };

  startFill = (): void => {
    if (this.plans.length === 0) {
      const text = this.panel.readText().trim();
      if (!text) {
        this.panel.setStatus('还没有回填计划：请先粘贴答案、导入文件，或点「复制 AI 提示词」', 'warn');
        return;
      }
      this.parseText(text, 'paste', true);
      return;
    }
    void this.startPlans();
  };

  /** 开始回填前重扫一次：章节/任务卡可能已经换过，旧计划里的题目容器作废 */
  private async startPlans(): Promise<void> {
    this.scan = scanAllFrames(document);
    if (this.scan.targets.length === 0) {
      if (!(await this.ensureQuestionsLoaded())) {
        this.panel.setStatus(
          '当前页面没有识别到题目：请切到题目任务卡，或重新粘贴答案后再试',
          'warn',
        );
        return;
      }
    }
    if (this.bank) this.rebuildPlans(false);
    await this.runFill();
  }

  stop = (): void => {
    if (!this.running) return;
    this.stopRequested = true;
    this.panel.log('已请求停止，正在结束当前题目…', 'warn');
  };

  updateSettings = (settings: Settings): void => {
    this.settings = saveSettings(settings);
    if (this.bank) this.rebuildPlans(false);
    else this.updateStats();
  };

  handleFile = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      // 导入只是把文件内容放进输入框：与粘贴走同一条解析路径，用户也能先看一眼再解析
      this.panel.writeText(text);
      this.panel.log(`已导入 ${file.name}（${text.length} 字），内容已放进「粘贴答案」的输入框`, 'ok');
      this.parseText(text, file.name);
    } catch (error) {
      this.panel.setStatus(`读取文件失败：${(error as Error).message}`, 'error');
    }
  };

  private rebuildPlans(announce: boolean): void {
    if (!this.bank) return;
    this.plans = buildPlans(this.scan.targets, this.bank, {
      skipAnswered: this.settings.skipAnswered,
    });
    this.renderPlans();
    this.updateStats();
    const summary = summarizePlans(this.plans);
    if (announce) {
      const parts = [
        `共 ${summary.total} 道题`,
        `待填 ${summary.ready}`,
        summary.missing ? `缺答案 ${summary.missing}` : '',
        summary.unsupported ? `不可填 ${summary.unsupported}` : '',
        summary.skipFilled ? `已填跳过 ${summary.skipFilled}` : '',
      ].filter(Boolean);
      this.panel.setStatus(parts.join(' · '), summary.ready > 0 ? 'ok' : 'warn');
      this.panel.log(
        `匹配方式：题号 ${summary.byStrategy.number} · 题干 ${summary.byStrategy.stem} · 顺序 ${summary.byStrategy.order} · qid ${summary.byStrategy.qid}`,
      );
    }
  }

  /** 把计划渲染成状态方阵；filled 决定格子是否点亮 */
  private renderPlans(): void {
    this.panel.renderPlans(
      this.plans.map((plan) => planRow(plan, this.filledIds.has(plan.target.id))),
      this.plans.length,
    );
  }

  /**
   * 四张卡片。关键是「待填」要跟着回填往下走：
   * 计划里的 status 填完仍然是 ready，照它显示的话整轮都停在 25，
   * 用户会以为卡片没更新。这里改成「还没填掉的 ready 题」。
   */
  private updateStats(): void {
    const summary = summarizePlans(this.plans);
    const { targets } = this.scan;

    // 「已填」= 页面上已经有答案的题：本次写进去的 + 本来就答过被跳过的。
    // 只数本次写入的话，开着「跳过已有作答」时会显示「25 道题 / 全 0」，
    // 看着像卡片坏了，其实每道题都已经有答案。
    const answered =
      this.plans.length === 0
        ? targets.filter((target) => target.existingAnswer).length
        : this.plans.filter(
            (plan) => plan.status === 'skip-filled' || this.filledIds.has(plan.target.id),
          ).length;
    const remaining = this.plans.filter(
      (plan) => plan.status === 'ready' && !this.filledIds.has(plan.target.id),
    ).length;
    // 还没有答案时也不能显示「25 道题 / 待填 0」：那正是「卡片没更新」的错觉来源。
    // 此时「待填」按页面里可写入的题数算，等有了答案再切成「已备好答案、等待写入」。
    const ready = this.plans.length === 0 ? targets.filter((target) => target.fillable).length : remaining;

    this.panel.setStats({
      total: targets.length,
      ready,
      missing: summary.missing,
      filled: answered,
    });
  }

  private async runFill(): Promise<void> {
    if (this.running) return;
    const ready = this.plans.filter((plan) => plan.status === 'ready');
    if (ready.length === 0) {
      // 还停在解析页就点了回填：页面是只读的，没有可写入控件，明确告诉用户先点「重做」
      const review = readReviewAnswers(document);
      if (review.answers.length > 0) {
        this.panel.setStatus(
          `当前是解析页（只读），正确答案已放进答案粘贴区（${review.answers.length} 道）：请先点页面上的「重做」，再点「开始回填」`,
          'warn',
        );
        return;
      }
      // 「跳过已有作答」默认开着，整卷都答过时这里最容易让人以为按钮坏了，
      // 所以把「为什么不用填」直接写清楚，并告诉用户去哪儿关掉
      const skipped = this.plans.filter((plan) => plan.status === 'skip-filled').length;
      this.panel.setStatus(
        skipped > 0
          ? `${skipped} 道题都已有作答，按「跳过已有作答」跳过了；要覆盖请到设置里关掉这一项`
          : '没有可回填的题目：答案是空的，或页面控件没找到',
        'warn',
      );
      if (skipped > 0) this.panel.log(`跳过 ${skipped} 道已有作答的题目（可在设置里关闭「跳过已有作答」）`, 'warn');
      return;
    }

    this.running = true;
    this.stopRequested = false;
    this.filledIds.clear();
    this.renderPlans();
    this.updateStats();
    this.panel.setBusy('fill');
    this.panel.log(
      `开始回填 ${ready.length} 道题${this.settings.dryRun ? '（预览模式，不写入页面）' : ''}`,
      'ok',
    );

    try {
      const summary = await runPlans(this.plans, {
        delayMs: this.settings.delayMs,
        dryRun: this.settings.dryRun,
        shouldStop: () => this.stopRequested,
        onProgress: (done, total, plan, result) => {
          if (result.ok) {
            // 状态方阵里把这格点亮、卡片上的待填/已填同步走：逐题都能看到进度
            this.filledIds.add(plan.target.id);
            this.renderPlans();
          }
          this.updateStats();
          const label = `#${plan.target.number ?? '?'} ${QUESTION_KIND_LABELS[plan.target.kind]} → ${
            result.expected || '空'
          }`;
          if (result.ok) {
            this.panel.log(
              `${label} ✓${result.message ? `（${result.message}）` : ''} [${done}/${total}]`,
              result.message ? 'warn' : 'ok',
            );
          } else {
            this.panel.log(`${label} ✗ ${result.message} [${done}/${total}]`, 'error');
          }
        },
      });

      // 作业页没有按题的保存按钮：写完统一走页面的「暂时保存」，
      // 它会把每个 UEditor 同步进隐藏域再提交，不然刷新就丢
      if (
        summary.filled > 0 &&
        !this.settings.dryRun &&
        savePageWork(this.scan.frame?.body ?? null)
      ) {
        this.panel.log('已调用页面「暂时保存」，把答案同步到服务器', 'ok');
      }

      const notReady = this.plans.length - ready.length;
      const parts = [
        `回填完成：成功 ${summary.filled}`,
        summary.failed ? `失败 ${summary.failed}` : '',
        summary.stopped ? '已中止' : '',
        notReady ? `跳过 ${notReady}` : '',
      ].filter(Boolean);
      this.panel.setStatus(parts.join(' · '), summary.failed === 0 ? 'ok' : 'warn');
      if (summary.failed > 0) {
        this.panel.log('有题目回填失败，请对着状态方阵逐题核对后再提交', 'error');
      } else {
        this.panel.log('全部可填题目已处理，提交前请抽查几道题', 'ok');
      }
    } finally {
      this.running = false;
      this.panel.setBusy(null);
    }
  }
}
