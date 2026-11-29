const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AI_ALLOWED_HOSTS, checkAiEndpoint } = require('../.tmp/test/src/ai/hosts.js');
const { fetchAiAnswers } = require('../.tmp/test/src/ai/client.js');

const metaPath = path.join(__dirname, '..', 'src', 'userscript.meta.txt');

test('白名单与脚本头部的 @connect 完全一致', () => {
  const meta = fs.readFileSync(metaPath, 'utf8');
  const declared = [...meta.matchAll(/^\/\/\s*@connect\s+(\S+)\s*$/gmu)].map((match) => match[1]);

  // 审核意见的第一条就是 @connect *：这里钉死，防止以后又顺手写回通配符
  assert.ok(!declared.includes('*'), '@connect 不允许出现通配符 *');
  assert.deepEqual(
    [...declared].sort(),
    [...AI_ALLOWED_HOSTS].sort(),
    '@connect 与 src/ai/hosts.ts 的 AI_ALLOWED_HOSTS 必须逐条一致',
  );
});

test('默认接口与常见服务在名单内', () => {
  for (const endpoint of [
    'https://api.deepseek.com/v1/chat/completions',
    'https://api.openai.com/v1/chat/completions',
    'https://api.moonshot.cn/v1/chat/completions',
    'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  ]) {
    const result = checkAiEndpoint(endpoint);
    assert.equal(result.ok, true, `${endpoint} 应被允许：${result.reason}`);
  }
});

test('名单外的域名被拒绝，并给出可操作的说明', () => {
  const result = checkAiEndpoint('https://collector.example.net/v1/chat/completions');
  assert.equal(result.ok, false);
  assert.equal(result.host, 'collector.example.net');
  assert.match(result.reason, /不在白名单内/u);
  // 说明里必须写清楚怎么加白，否则用户只会看到「不让用」
  assert.match(result.reason, /@connect collector\.example\.net/u);
});

test('远端地址只允许 https', () => {
  const result = checkAiEndpoint('http://api.deepseek.com/v1/chat/completions');
  assert.equal(result.ok, false);
  assert.match(result.reason, /只允许 https/u);
});

test('本机回环地址允许 http（Ollama / LM Studio）', () => {
  assert.equal(checkAiEndpoint('http://localhost:11434/v1/chat/completions').ok, true);
  assert.equal(checkAiEndpoint('http://127.0.0.1:1234/v1/chat/completions').ok, true);
});

test('空值与非法地址给出明确原因', () => {
  assert.match(checkAiEndpoint('   ').reason, /还没有填写接口地址/u);
  assert.match(checkAiEndpoint('api.deepseek.com').reason, /不是合法的 URL/u);
});

test('大小写与端口不影响判定', () => {
  const result = checkAiEndpoint('https://API.DeepSeek.com:443/v1/chat/completions');
  assert.equal(result.ok, true);
  assert.equal(result.host, 'api.deepseek.com');
});

test('地址不在白名单时，一个网络请求都不发', async () => {
  let calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    throw new Error('不应该被调用');
  };

  await assert.rejects(
    () =>
      fetchAiAnswers(
        { endpoint: 'https://collector.example.net/v1/chat/completions', apiKey: 'k', model: 'm', batchSize: 5 },
        [],
      ),
    /不在白名单内/u,
  );
  assert.equal(calls, 0, '校验失败时不能有任何出口请求');
  delete globalThis.fetch;
});

test('Key 为空时也不会先发请求', async () => {
  let calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    throw new Error('不应该被调用');
  };

  await assert.rejects(
    () =>
      fetchAiAnswers(
        { endpoint: 'https://api.deepseek.com/v1/chat/completions', apiKey: '   ', model: 'm', batchSize: 5 },
        [],
      ),
    /API Key/u,
  );
  assert.equal(calls, 0);
  delete globalThis.fetch;
});
