/**
 * 油猴 API 的最小声明。
 *
 * 这里只声明本项目实际用到的三个接口；运行时会先做 `typeof` 判断，未授权或换用
 * 不支持的管理器时自动退回浏览器原生实现。
 */

interface GmXhrDetails {
  method: string;
  url: string;
  headers?: Record<string, string>;
  data?: string;
  timeout?: number;
  responseType?: string;
  onload?: (response: { status: number; responseText: string; response?: unknown }) => void;
  onerror?: (error: { error?: string; message?: string }) => void;
  ontimeout?: () => void;
  onabort?: () => void;
}

declare function GM_xmlhttpRequest(details: GmXhrDetails): { abort: () => void };
declare function GM_setClipboard(text: string, info?: string): void;
