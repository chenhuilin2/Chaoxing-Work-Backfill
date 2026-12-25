import { callPageFunction, hasPageFunction, windowOf } from '../infrastructure/env';
import { normalizeInlineWhitespace } from '../utils/text';

function dispatch(element: Element, type: string): void {
  element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
}

export function scrollIntoViewSafe(element: Element): void {
  try {
    (element as HTMLElement).scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  } catch {
    // 部分容器不支持平滑滚动，忽略
  }
}

/**
 * 像用户一样点击。
 *
 * 优先用 `element.click()`：学习通把作答逻辑写在 `onclick` 内联属性上
 * （`addChoice(this)` / `saveSingleSelect(this,'qid')`），原生 click 会原样触发，
 * 连带执行页面自己的状态同步与埋点。合成事件仅作为兜底，防止某些老页面只监听
 * mousedown。
 */
export function clickLikeUser(element: HTMLElement): boolean {
  scrollIntoViewSafe(element);
  try {
    element.click();
    return true;
  } catch {
    // 继续尝试合成事件
  }
  try {
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: windowOf(element) }));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 写受控输入框的值。
 *
 * React / Vue 会把 `value` 劫持成自己的 getter/setter，直接 `input.value = x` 只改 DOM
 * 不改状态，提交时又变回空。这里走原型上的原生 setter，再补 input/change 事件，
 * 让框架的监听器收到变更（与头歌脚本处理 React 输入框的做法一致）。
 */
export function setNativeValue(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): boolean {
  // 用节点自己的原型找 value setter：跨 iframe 的节点 instanceof HTMLInputElement 会是 false，
  // 而 Object.getPrototypeOf 不受 realm 影响
  const prototype = Object.getPrototypeOf(input) as object | null;
  const descriptor = prototype ? Object.getOwnPropertyDescriptor(prototype, 'value') : undefined;
  try {
    input.focus?.();
    if (descriptor?.set) descriptor.set.call(input, value);
    else input.value = value;
  } catch {
    try {
      input.value = value;
    } catch {
      return false;
    }
  }
  dispatch(input, 'input');
  dispatch(input, 'change');
  dispatch(input, 'keyup');
  input.blur?.();
  dispatch(input, 'blur');
  return normalizeInlineWhitespace(input.value) === normalizeInlineWhitespace(value);
}

/** 写 contenteditable 区域（部分版本的简答题不用 UEditor） */
export function writeEditable(element: HTMLElement, text: string): boolean {
  try {
    element.focus?.();
    element.textContent = text;
    dispatch(element, 'input');
    dispatch(element, 'change');
    dispatch(element, 'keyup');
    element.blur?.();
    dispatch(element, 'blur');
    return true;
  } catch {
    return false;
  }
}

/** 从 onclick 里取出调用参数，例如 saveQuestion('123','456') → ['123','456'] */
export function parseOnclickArgs(element: Element, functionName: string): string[] {
  const code = element.getAttribute('onclick') ?? '';
  const matched = code.match(new RegExp(`${functionName}\\s*\\(([^)]*)\\)`, 'iu'));
  if (!matched?.[1]) return [];
  return Array.from(matched[1].matchAll(/['"]?([^,'"]+)['"]?/gu))
    .map((item) => (item[1] ?? '').trim())
    .filter((item) => item && item !== 'this');
}

/**
 * 触发「保存本题 / 本空」。
 *
 * 试卷页的保存是**按空**提交的：`<a onclick="saveQuestion('qid','dataId')">`。
 * 只改编辑器不点保存，页面状态不会进服务端，刷新后全丢。这里优先点该空自己的
 * 保存按钮（作用域从空位容器往上找），找不到再退回整题范围。
 */
export function triggerSave(
  holder: Element | null,
  container: Element,
  qid: string,
  dataId: string,
): boolean {
  const SAVE_SELECTOR = 'a[onclick*="saveQuestion"], a[onclick*="saveFill"], .savebtndiv a, .saveButtonClass';
  const scopes = [holder, container].filter((scope): scope is Element => Boolean(scope));

  for (const scope of scopes) {
    const candidates = Array.from(scope.querySelectorAll<HTMLElement>(SAVE_SELECTOR));
    if (candidates.length === 0) continue;
    const preferred =
      candidates.find((element) => {
        const args = parseOnclickArgs(element, 'saveQuestion');
        return dataId ? args.some((arg) => arg === dataId) : args[0] === qid;
      }) ?? candidates[0];
    if (preferred) {
      // 直接调用页面函数比点按钮更稳：学习通会把非当前空的容器设成
      // pointer-events:none，按钮点得到 DOM 但收不到真实点击
      const args = parseOnclickArgs(preferred, 'saveQuestion');
      if (args.length >= 2 && callPageFunction('saveQuestion', preferred, args[0], args[1])) return true;
      clickLikeUser(preferred);
      return true;
    }
  }
  return false;
}

/**
 * 整页「暂时保存」：作业页（实验题等）没有按题的保存按钮，页面上只有一个
 * `saveWork()`，它自己会 `syncAnswer` 把所有 UEditor 同步进隐藏域再统一 POST。
 * 逐题写完后再调一次，否则内容只留在编辑器里，刷新或关页就丢。
 */
export function savePageWork(host?: Element | null): boolean {
  // 题目在嵌套 iframe 里时，saveWork 挂在内层 window 上：按 host 所属文档找
  if (!hasPageFunction('saveWork', host)) return false;
  // silentSuccess：不弹「保存成功」的 toast，避免盖住面板上的回填结果
  return callPageFunction('saveWork', host, { silentSuccess: true });
}
