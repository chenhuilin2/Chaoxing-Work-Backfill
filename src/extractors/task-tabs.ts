import { collectDocuments } from '../utils/frames';
import { normalizeInlineWhitespace } from '../utils/text';

/**
 * 学习通知识卡片页的「任务卡」切换栏（视频 / 章节测验 / 章节练习 / 作业 / 考试 …）。
 *
 * 来源：同作者 Chaoxing-Work-Export 项目的 task-tab-locator 实测结论 —— 任务卡内容是
 * **懒加载**的：没被激活的卡，其内部 iframe 的真实地址只存在 `_src` 属性上，点击该卡
 * 触发页面自己的 `changeDisplayContent()` 后才会写回 `src` 并把答题页加载出来。
 * 所以章节练习 / 测验页停在「视频」卡时，整个页面没有任何题目 DOM，回填面板必须先把
 * 题目类任务卡点开，才能等到答题 iframe 出现。
 */
const TAB_BAR_SELECTORS = ['#prev_tab', '.prev_list', '.prev_ul'] as const;
const TAB_ITEM_SELECTORS = ['li[role="option"]', '.prev_ul li', 'li'] as const;
/** 承载题目的任务卡关键词（章节测验 / 作业 / 考试 / 章节练习 …） */
const QUESTION_TAB_PATTERN = /测验|作业|考试|练习|测试|自测/u;
const ACTIVE_CLASSES = ['active', 'on', 'cur', 'current', 'selected'] as const;

export type QuestionTabState = 'active' | 'switched' | 'missing';

function tabTitle(element: Element): string {
  const candidates = [
    element.getAttribute('title'),
    element.querySelector('.spanText')?.textContent,
    // 真实结构是 <span class="num">2</span><span class="spanText">章节测验</span>，兜底去序号
    (element.textContent ?? '').replace(/^\d+\s*/u, ''),
  ];
  for (const candidate of candidates) {
    const title = normalizeInlineWhitespace(candidate ?? '');
    if (title) return title;
  }
  return '';
}

function isActiveTab(element: Element): boolean {
  if (element.getAttribute('aria-current') === 'true') return true;
  if (element.getAttribute('aria-selected') === 'true') return true;
  if (ACTIVE_CLASSES.some((className) => element.classList.contains(className))) return true;
  return Boolean(element.closest(ACTIVE_CLASSES.map((className) => `.${className}`).join(',')));
}

/** 任务卡栏可能在顶层文档，也可能在同源 iframe 里，逐层找先命中的文档 */
function tabBarDocument(root: Document): Document | null {
  for (const doc of collectDocuments(root)) {
    if (TAB_BAR_SELECTORS.some((selector) => doc.querySelector(selector) !== null)) return doc;
  }
  return null;
}

function tabElements(root: Document): HTMLElement[] {
  const doc = tabBarDocument(root);
  if (!doc) return [];
  for (const barSelector of TAB_BAR_SELECTORS) {
    const bar = doc.querySelector(barSelector);
    if (!bar) continue;
    for (const itemSelector of TAB_ITEM_SELECTORS) {
      const items = Array.from(bar.querySelectorAll<HTMLElement>(itemSelector)).filter(
        (element) => tabTitle(element).length > 0,
      );
      if (items.length > 0) return items;
    }
  }
  return [];
}

export function findQuestionTab(root: Document = document): HTMLElement | null {
  return tabElements(root).find((element) => QUESTION_TAB_PATTERN.test(tabTitle(element))) ?? null;
}

export function isQuestionTabActive(root: Document = document): boolean {
  const tab = findQuestionTab(root);
  return tab ? isActiveTab(tab) : false;
}

/**
 * 确保题目类任务卡处于激活状态。
 *
 * 已激活返回 active；本次真的点了返回 switched；页面上没有任务卡栏或没有题目卡返回 missing。
 * 点击方式与页面自身一致（mousedown / mouseup / click），触发挂在 li 上的 changeDisplayContent()。
 */
export function activateQuestionTab(root: Document = document): QuestionTabState {
  const tab = findQuestionTab(root);
  if (!tab) return 'missing';
  if (isActiveTab(tab)) return 'active';
  try {
    tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  } catch {
    // 部分容器不支持 scrollIntoView 参数，忽略
  }
  try {
    for (const type of ['mousedown', 'mouseup'] as const) {
      const event =
        typeof MouseEvent === 'function'
          ? new MouseEvent(type, { bubbles: true, cancelable: true })
          : new Event(type, { bubbles: true, cancelable: true });
      tab.dispatchEvent(event);
    }
    tab.click();
    return 'switched';
  } catch {
    return 'missing';
  }
}
