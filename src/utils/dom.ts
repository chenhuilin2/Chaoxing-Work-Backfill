import { normalizeInlineWhitespace } from './text';

export function isElement(node: unknown): node is Element {
  return typeof node === 'object' && node !== null && (node as Node).nodeType === 1;
}

export function queryAll<T extends Element>(root: ParentNode, selector: string): T[] {
  try {
    return Array.from(root.querySelectorAll<T>(selector));
  } catch {
    return [];
  }
}

export function firstMatch<T extends Element>(
  root: ParentNode,
  selectors: readonly string[],
): T | null {
  for (const selector of selectors) {
    const element = queryAll<T>(root, selector)[0];
    if (element) return element;
  }
  return null;
}

/** 元素及其自身的文本（去空白），用于题干/选项等短文本读取 */
export function textOf(node: Element | null | undefined): string {
  if (!node) return '';
  return normalizeInlineWhitespace(node.textContent ?? '');
}

/** 题号：优先「12.」「12、」，其次纯数字 */
export function parseLeadingNumber(text: string): number | null {
  const matched = normalizeInlineWhitespace(text).match(/^\s*(\d{1,3})\s*(?:[.、．)）]|$)/u);
  if (!matched?.[1]) return null;
  const value = Number.parseInt(matched[1], 10);
  return Number.isFinite(value) ? value : null;
}

export function closestAny(element: Element | null, selectors: readonly string[]): Element | null {
  if (!element) return null;
  for (const selector of selectors) {
    try {
      const matched = element.closest(selector);
      if (matched) return matched;
    } catch {
      // 选择器不合法时跳过，不影响其余候选
    }
  }
  return null;
}

/** 元素是否被显式隐藏（内联 display:none / hidden 属性），用于排除答题卡的隐藏模板 */
export function isHidden(element: Element): boolean {
  if ((element as HTMLElement).hidden) return true;
  const style = element.getAttribute('style') ?? '';
  return /display\s*:\s*none/iu.test(style);
}

/** 取元素上的数字 id（qid / dataId），要求至少 4 位，避免读到题号「1」 */
export function extractNumericId(raw: string | null | undefined): string {
  const matched = (raw ?? '').match(/\d{4,}/u);
  return matched?.[0] ?? '';
}
