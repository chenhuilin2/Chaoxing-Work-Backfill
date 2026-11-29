/**
 * 页面运行时访问层。
 *
 * 油猴沙箱里 `window` 是页面的代理，但 `UE.getEditor` 这类由页面脚本挂到 window 上的
 * 全局对象，必须拿真窗口才稳（部分管理器会在代理里丢掉非标准属性）。所有跨到页面
 * 上下文的调用都收在这一个文件里，便于排查。
 */

declare const unsafeWindow: Record<string, unknown> | undefined;

export type PageWindow = Window & Record<string, unknown>;

export function pageWindow(): PageWindow {
  try {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow) {
      return unsafeWindow as unknown as PageWindow;
    }
  } catch {
    // 未授权 unsafeWindow 时退回当前 window
  }
  return window as unknown as PageWindow;
}

export interface UEditorLike {
  setContent?: (html: string) => void;
  getContent?: () => string;
  setContentForSave?: (html: string) => void;
  fireEvent?: (name: string) => void;
  focus?: (toEnd?: boolean) => void;
  blur?: () => void;
  sync?: () => void;
}

/** 取 UEditor 实例；页面没装编辑器时返回 null */
export function getUEditor(id: string): UEditorLike | null {
  if (!id) return null;
  const win = pageWindow() as unknown as { UE?: { getEditor?: (name: string) => UEditorLike } };
  try {
    return win.UE?.getEditor?.(id) ?? null;
  } catch {
    return null;
  }
}

/** 调用页面上的全局函数（addChoice / saveQuestion 等），失败返回 false */
export function callPageFunction(name: string, ...args: unknown[]): boolean {
  const target = (pageWindow() as unknown as Record<string, unknown>)[name];
  if (typeof target !== 'function') return false;
  try {
    (target as (...params: unknown[]) => unknown).apply(pageWindow(), args);
    return true;
  } catch {
    return false;
  }
}

export function hasPageFunction(name: string): boolean {
  return typeof (pageWindow() as unknown as Record<string, unknown>)[name] === 'function';
}
