export interface HttpRequest {
  readonly url: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
  readonly timeoutMs?: number;
}

export interface HttpResponse {
  readonly status: number;
  readonly text: string;
}

/**
 * 统一的 HTTP 出口。
 *
 * 学习通页面里直接 `fetch` 第三方大模型接口会被 CORS 拦下（多数模型服务不返回
 * Access-Control-Allow-Origin），因此优先走 `GM_xmlhttpRequest`，它不受同源策略限制；
 * 没有该 API 时退回 fetch，并把「可能是跨域」写进错误信息，避免用户以为是 Key 错了。
 */
export function requestText(request: HttpRequest): Promise<HttpResponse> {
  const { url, method = 'POST', headers = {}, body, timeoutMs = 120_000 } = request;

  return new Promise<HttpResponse>((resolve, reject) => {
    if (typeof GM_xmlhttpRequest === 'function') {
      try {
        GM_xmlhttpRequest({
          method,
          url,
          headers,
          data: body,
          timeout: timeoutMs,
          onload: (response) => resolve({ status: response.status, text: response.responseText ?? '' }),
          onerror: (error) =>
            reject(new Error(`网络请求失败：${error?.error ?? error?.message ?? '未知错误'}`)),
          ontimeout: () => reject(new Error('请求超时，请检查网络或接口地址')),
          onabort: () => reject(new Error('请求已取消')),
        });
        return;
      } catch (error) {
        reject(error instanceof Error ? error : new Error('发起请求失败'));
        return;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    fetch(url, { method, headers, body, signal: controller.signal })
      .then(async (response) => {
        resolve({ status: response.status, text: await response.text() });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        reject(new Error(`浏览器直连失败（可能是跨域限制）：${message}`));
      })
      .finally(() => clearTimeout(timer));
  });
}
