import type { AnswerBank, AnswerItem, QuestionTarget } from '../domain/types';
import { buildAiPrompt, chunkTargets } from '../answers/prompt';
import { parseAnswerText } from '../answers/parse';
import { requestText } from '../infrastructure/http';
import { checkAiEndpoint } from './hosts';

export interface AiConfig {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly batchSize: number;
}

export interface AiHooks {
  readonly onProgress?: (message: string) => void;
  readonly shouldStop?: () => boolean;
}

const SYSTEM_PROMPT =
  '你是严谨的课程答题助手。你只输出符合要求的 JSON 数组，不输出解释、寒暄或 Markdown 代码块。';

/** 模型常把 JSON 包在 ```json 里或前后带说明，这里截出最外层的 JSON 块 */
export function extractJsonBlock(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/iu);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const startArray = candidate.indexOf('[');
  const startObject = candidate.indexOf('{');
  const start =
    startArray === -1 ? startObject : startObject === -1 ? startArray : Math.min(startArray, startObject);
  if (start === -1) return candidate;

  const isArray = candidate[start] === '[';
  const end = isArray ? candidate.lastIndexOf(']') : candidate.lastIndexOf('}');
  if (end <= start) return candidate;
  return candidate.slice(start, end + 1);
}

function mergeBanks(banks: readonly AnswerBank[]): AnswerBank {
  const items: AnswerItem[] = [];
  const warnings: string[] = [];
  for (const bank of banks) {
    items.push(...bank.items);
    warnings.push(...bank.warnings);
  }
  return { title: '', items, warnings };
}

/**
 * 批量请求 OpenAI 兼容接口（DeepSeek / Kimi / 本地 Ollama 都可用）。
 *
 * 按批发送而不是一次全发：整卷几十道题一次请求很容易被截断，且一旦失败整批作废。
 * 逐批串行，任一失败只记错误、不中断后续批次。
 */
export async function fetchAiAnswers(
  config: AiConfig,
  targets: readonly QuestionTarget[],
  hooks: AiHooks = {},
): Promise<{ bank: AnswerBank; errors: string[] }> {
  // 先确认目的地允许访问，再校验 Key：宁可停在本地，也不把第一道题发出去
  const endpoint = checkAiEndpoint(config.endpoint);
  if (!endpoint.ok) throw new Error(endpoint.reason ?? '接口地址不被允许');
  if (!config.apiKey.trim()) throw new Error('还没有填写 API Key');
  const chunks = chunkTargets(targets, config.batchSize || 12);
  const banks: AnswerBank[] = [];
  const errors: string[] = [];

  for (let index = 0; index < chunks.length; index += 1) {
    if (hooks.shouldStop?.()) break;
    const chunk = chunks[index] ?? [];
    hooks.onProgress?.(`正在请求第 ${index + 1}/${chunks.length} 批（${chunk.length} 题）`);
    try {
      const response = await requestText({
        url: config.endpoint,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: config.model.trim() || 'deepseek-chat',
          temperature: 0.2,
          stream: false,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildAiPrompt(chunk) },
          ],
        }),
      });

      if (response.status < 200 || response.status >= 300) {
        errors.push(`第 ${index + 1} 批请求失败（HTTP ${response.status}）：${response.text.slice(0, 200)}`);
        continue;
      }

      let content = '';
      try {
        const parsed = JSON.parse(response.text) as {
          choices?: { message?: { content?: string } }[];
          error?: { message?: string };
        };
        content = parsed.choices?.[0]?.message?.content ?? '';
        if (!content && parsed.error?.message) {
          errors.push(`第 ${index + 1} 批接口报错：${parsed.error.message}`);
          continue;
        }
      } catch {
        content = response.text;
      }

      const bank = parseAnswerText(extractJsonBlock(content), { source: 'ai' });
      if (bank.items.length === 0) {
        errors.push(`第 ${index + 1} 批没有解析出答案：${content.slice(0, 120)}`);
        continue;
      }
      banks.push(bank);
    } catch (error) {
      errors.push(`第 ${index + 1} 批：${(error as Error).message}`);
    }
  }

  return { bank: mergeBanks(banks), errors };
}
