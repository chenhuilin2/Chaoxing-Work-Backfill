/**
 * AI 直连允许访问的域名白名单。
 *
 * 这份列表必须与 `src/userscript.meta.txt` 里的 `@connect` 逐条一致
 * （`tests/ai-hosts.test.cjs` 会比对，改一处忘了另一处测试就会红）。
 *
 * 为什么要两道锁：
 * - `@connect` 是给用户脚本管理器看的，脚本猫对未声明的域名会弹确认、Tampermonkey 直接拒绝；
 * - 但用户可以把接口地址填成任意域名，如果代码不校验，`@connect` 写得再窄也只是「提示」。
 *   所以发送前再按这份名单拦一次，保证「只往声明的域名发数据」是可验证的事实。
 *
 * 需要接自建网关/小众服务时：往 `userscript.meta.txt` 加一条 `@connect <host>`，
 * 再往这里加同一个 host，重新构建即可。
 */
export const AI_ALLOWED_HOSTS = [
  'api.deepseek.com',
  'api.openai.com',
  'api.moonshot.cn',
  'dashscope.aliyuncs.com',
  'open.bigmodel.cn',
  'api.siliconflow.cn',
  'api.groq.com',
  'api.mistral.ai',
  'generativelanguage.googleapis.com',
  // 本机跑的 Ollama / LM Studio 之类，不出网
  'localhost',
  '127.0.0.1',
] as const;

/** 名单里允许用 http 的主机：仅本机回环，避免明文把 Key 和题目发出去 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);

export interface EndpointCheck {
  readonly ok: boolean;
  readonly host: string;
  /** ok 为 false 时给的、可直接展示给用户的说明 */
  readonly reason?: string;
}

/**
 * 校验用户填的接口地址是否允许请求。
 *
 * 纯函数、不发请求，方便单测，也方便在发送前一刻再拦一次
 * （用户可能在计划生成后才改设置）。
 */
export function checkAiEndpoint(endpoint: string): EndpointCheck {
  const raw = endpoint.trim();
  if (!raw) return { ok: false, host: '', reason: '还没有填写接口地址' };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, host: '', reason: '接口地址不是合法的 URL（需要以 https:// 开头）' };
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  const isLoopback = LOOPBACK_HOSTS.has(host);

  if (url.protocol !== 'https:' && !(isLoopback && url.protocol === 'http:')) {
    return {
      ok: false,
      host,
      reason: `只允许 https 接口；本机回环地址（localhost / 127.0.0.1）可用 http。当前是 ${url.protocol}`,
    };
  }

  if (!(AI_ALLOWED_HOSTS as readonly string[]).includes(host)) {
    return {
      ok: false,
      host,
      // 完整域名清单放在 README 和输入的 title 里：错误提示要能一眼读完，不该刷屏
      reason: `${host} 不在白名单内，脚本不会向它发送题目。完整名单见 README「数据流向与网络权限」；如确需该服务，请在脚本头加一条 @connect ${host}，并在源码白名单里同步后重新构建`,
    };
  }

  return { ok: true, host };
}
