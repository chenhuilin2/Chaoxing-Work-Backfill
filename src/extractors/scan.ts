import type { ChoiceOption, QuestionKind, QuestionTarget } from '../domain/types';
import { QUESTION_KIND_LABELS } from '../domain/types';
import { normalizeInlineWhitespace, normalizeStem } from '../utils/text';
import { isHidden, queryAll, extractNumericId, textOf } from '../utils/dom';
import { collectDocuments } from '../utils/frames';
import { readBlankAnswers, readBlankSlots, readEssayAnswer, readEssaySlot } from './controls';
import { resolveKind, parseNumberFromTitle } from './kind';
import { readOptions } from './options';
import { readStem } from './stem';

/** 题目容器候选，前面的优先（`.singleQuesId` 是学习通最外层、最完整的单题包裹） */
const CONTAINER_SELECTORS = ['.singleQuesId', '.questionLi', '.TiMu.newTiMu', '.TiMu'] as const;

const TITLE_SELECTORS = [
  '.mark_title',
  '.newTestTitle',
  '.TestTitle_name',
  '.testTitle',
  '.courseName',
  '.chapterText',
  '#prev_title',
  '.prev_title',
  'h1',
] as const;

export type PageKind = 'work' | 'exam' | 'unknown';

export interface ScanResult {
  readonly targets: readonly QuestionTarget[];
  readonly title: string;
  readonly pageKind: PageKind;
}

/**
 * 收集所有题目容器。
 *
 * 同一道题往往命中多个选择器（`.singleQuesId` 里套着 `.TiMu`），这里按优先级贪心：
 * 已被收录元素**包含**的候选跳过；**包含**已收录元素的候选同样跳过。
 *
 * 后者是必须的：试卷页最外层的 `<div class="FullfanyaMarking TiMu">` 也带 TiMu
 * 类名，若把它当成「一道题」，第一题的选项就会变成全卷所有选项。
 */
export function collectContainers(root: ParentNode): Element[] {
  const accepted: Element[] = [];
  for (const selector of CONTAINER_SELECTORS) {
    for (const element of queryAll(root, selector)) {
      if (accepted.some((item) => item === element || item.contains(element))) continue;
      if (accepted.some((item) => element.contains(item))) continue;
      accepted.push(element);
    }
  }
  return accepted;
}

export function resolveQid(container: Element): string {
  const hiddenQuestionId = container.querySelector<HTMLInputElement>('input[name="questionId"]')?.value ?? '';
  const candidates = [
    hiddenQuestionId,
    container.getAttribute('data'),
    container.getAttribute('qid'),
    container.getAttribute('id'),
    container.querySelector('[qid]')?.getAttribute('qid') ?? '',
    container.querySelector('input[id^="answer"]')?.getAttribute('id') ?? '',
  ];
  for (const candidate of candidates) {
    const id = extractNumericId(candidate);
    if (id) return id;
  }
  return '';
}

/** 读取当前已选中的选项字母（不依赖隐藏域，兼容 review 视图） */
function readSelectedKeys(options: readonly ChoiceOption[]): string[] {
  const keys: string[] = [];
  for (const option of options) {
    const element = option.element;
    const marked =
      element.querySelector('.check_answer, .check_answer_dx') !== null ||
      element.classList.contains('check_answer') ||
      element.classList.contains('check_answer_dx') ||
      element.getAttribute('aria-checked') === 'true';
    const checked = element.querySelector<HTMLInputElement>('input:checked') !== null;
    if (marked || checked) keys.push(option.key);
  }
  return keys.sort();
}

function readExistingAnswer(
  container: Element,
  qid: string,
  kind: QuestionKind,
  options: readonly ChoiceOption[],
): string {
  if (kind === 'single' || kind === 'multiple' || kind === 'judge') {
    // 先看界面选中态：新版页面的隐藏域写的是被打乱的 data 混淆码，不是界面字母；
    // 两者对不上时以界面选中的选项字母为准。识别不到选中态才退回隐藏域。
    const selected = readSelectedKeys(options).join('');
    if (selected) return selected;
    const hidden = container.querySelector<HTMLInputElement>(
      qid ? `#answer${qid}, input[name="answer${qid}"]` : 'input[id^="answer"]',
    );
    return normalizeInlineWhitespace(hidden?.value ?? '');
  }
  if (kind === 'blank') return readBlankAnswers(readBlankSlots(container));
  return readEssayAnswer(readEssaySlot(container));
}

/** 页面自己绑定的作答函数：出现任意一个，说明选项是可点的 */
const CLICKABLE_HANDLERS = ['addChoice', 'addMultipleChoice', 'saveSingleSelect', 'clickSaveMultiSelect'] as const;

/**
 * 选项是否真的能作答。
 *
 * 已批阅 / 预览视图也会渲染出选项（`.mark_letter li`），但没有 onclick、没有隐藏
 * 答案域、也没有 radio/checkbox，点上去毫无作用。如果不区分，面板会在这种页面上
 * 显示「全部可回填」，用户点完才发现白忙一场。
 */
function isChoiceInteractive(
  container: Element,
  options: readonly ChoiceOption[],
  qid: string,
): boolean {
  const clickable = options.some((option) => {
    const code = option.element.getAttribute('onclick') ?? '';
    if (CLICKABLE_HANDLERS.some((name) => code.includes(name))) return true;
    return option.element.querySelector('input[type="radio"], input[type="checkbox"]') !== null;
  });
  if (clickable) return true;
  if (!qid) return false;
  return container.querySelector(`#answer${qid}, input[name="answer${qid}"]`) !== null;
}

function buildTarget(container: Element, index: number): QuestionTarget | null {
  const qid = resolveQid(container);
  const { kind, label } = resolveKind(container, qid);
  const stem = readStem(container);
  if (!stem.text && kind !== 'blank' && kind !== 'essay') return null;

  // 题型来自「兜底推断」时，题干里的标注在上面已经参与判定，这里只负责展示标签
  const kindLabel = QUESTION_KIND_LABELS[kind];
  const options = kind === 'single' || kind === 'multiple' || kind === 'judge'
    ? readOptions(container).options
    : [];
  const blanks = kind === 'blank' ? readBlankSlots(container) : [];
  const essay = kind === 'essay' ? readEssaySlot(container) : null;

  const fillable =
    kind === 'blank'
      ? blanks.length > 0
      : kind === 'essay'
        ? essay !== null
        : options.length > 0 && isChoiceInteractive(container, options, qid);

  return {
    id: qid || `q${index + 1}`,
    qid,
    number: parseNumberFromTitle(container),
    kind,
    kindLabel: label ? `${kindLabel} · ${normalizeInlineWhitespace(label).slice(0, 16)}` : kindLabel,
    stem: stem.text,
    stemKey: normalizeStem(stem.text),
    options,
    blanks,
    essay,
    container: container as HTMLElement,
    existingAnswer: readExistingAnswer(container, qid, kind, options),
    fillable,
  };
}

export function readPageTitle(root: ParentNode): string {
  for (const selector of TITLE_SELECTORS) {
    const value = normalizeInlineWhitespace(textOf(root.querySelector(selector)));
    if (value) return value.replace(/[-_|]\s*学习通.*$/u, '').trim();
  }
  return normalizeInlineWhitespace((root as Document).title ?? '').replace(/[-_|]\s*学习通.*$/u, '').trim();
}

export function detectPageKind(): PageKind {
  try {
    const path = window.location.pathname;
    if (/\/exam\//u.test(path) || document.querySelector('#fanyaMarking, .marking_content')) return 'exam';
    if (/\/work\//u.test(path) || document.querySelector('#ZyBottom')) return 'work';
  } catch {
    // 跨域访问 location 失败时按未知处理
  }
  return 'unknown';
}

/** 扫描当前文档里的所有题目（只认真正可作答的容器） */
export function scanQuestions(root: ParentNode = document): ScanResult {
  const containers = collectContainers(root).filter((container) => !isHidden(container));
  const targets: QuestionTarget[] = [];
  containers.forEach((container, index) => {
    const target = buildTarget(container, index);
    if (target) targets.push(target);
  });
  return { targets, title: readPageTitle(root), pageKind: detectPageKind() };
}

/** 页面里是否有可作答的题目（决定是否挂载面板） */
export function hasQuestionContainers(root: ParentNode = document): boolean {
  return collectContainers(root).some((container) => !isHidden(container));
}

export interface MultiFrameScanResult extends ScanResult {
  /** 题目实际所在的文档（用于在对应 window 上调用页面函数）；没有题目时为 null */
  readonly frame: Document | null;
}

/**
 * 跨同源 iframe 扫描。
 *
 * 章节练习 / 章节测验的题目在 3~4 层嵌套 iframe 的答题页里，面板挂在最外层窗口，
 * 所以要把所有能访问的同源文档扫一遍再合并。外层文档若有章节标题（`#prev_title` /
 * `.prev_title`）优先采用，否则用题目所在文档的标题。
 */
export function scanAllFrames(root: Document = document): MultiFrameScanResult {
  const targets: QuestionTarget[] = [];
  let frame: Document | null = null;
  let pageKind: PageKind = 'unknown';

  for (const doc of collectDocuments(root)) {
    const result = scanQuestions(doc);
    if (result.targets.length === 0) continue;
    if (frame === null) {
      frame = doc;
      pageKind = result.pageKind;
    }
    targets.push(...result.targets);
  }

  const outerTitle = readPageTitle(root);
  const title = outerTitle || (frame ? readPageTitle(frame) : '');
  return { targets, title, pageKind, frame };
}

/** 任意可访问的同源文档里是否有题目容器 */
export function hasQuestionContainersAnywhere(root: Document = document): boolean {
  return collectDocuments(root).some((doc) => hasQuestionContainers(doc));
}

/**
 * 是否学习通的学生学习页 / 知识卡片页：章节树或任务卡栏存在。
 * 这类页面默认停在「视频」卡时没有任何题目 DOM，但面板仍应给出入口（点开后自动切任务卡）。
 */
export function isStudyShell(root: Document = document): boolean {
  return collectDocuments(root).some(
    (doc) => doc.querySelector('#coursetree, #prev_tab, .prev_list') !== null,
  );
}
