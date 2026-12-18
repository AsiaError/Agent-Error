import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../patches/dsh-llm-pi-ai.diff', import.meta.url), 'utf8');
const start = source.indexOf('+\t\t\t\tconst cloudflareWire =');
assert.notEqual(start, -1, 'Cloudflare guard must be shipped in the runtime patch');
const end = source.indexOf('\n \t\t\t\tlet lastResponse;', start);
assert.notEqual(end, -1, 'Cloudflare helper must end before the adapter response state');
const helper = source.slice(start + 1, end).split('\n').map((line) => line.slice(1)).join('\n');

function buildFetch(model, options) {
  return Function('model', 'options', `${helper}\nreturn { cloudflareWire, cloudflareFetch };`)(model, options);
}

test('Cloudflare normalizer emits valid string role/content messages and preserves tool calls', async () => {
  let captured;
  const options = {
    fetch: async (_input, init) => {
      captured = JSON.parse(init.body);
      return { ok: true };
    },
  };
  const { cloudflareWire, cloudflareFetch } = buildFetch(
    { api: 'openai-completions', baseUrl: 'https://api.cloudflare.com/client/v4/accounts/a/ai/v1' },
    options,
  );
  assert.equal(cloudflareWire, true);
  await cloudflareFetch('https://example.test', {
    body: JSON.stringify({
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'system' }] },
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: [{ type: 'text', text: 'answer' }, { type: 'image_url', image_url: {} }], tool_calls: [{ id: 'call-1' }] },
        { content: 'drop this incomplete message' },
      ],
    }),
  });
  assert.deepEqual(captured.messages, [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'answer\n[image]', tool_calls: [{ id: 'call-1' }] },
  ]);
  for (const message of captured.messages) {
    assert.equal(typeof message.role, 'string');
    assert.equal(typeof message.content, 'string');
  }
});

test('non-Cloudflare OpenAI-compatible models do not activate the normalizer', () => {
  const options = { fetch: () => {} };
  const { cloudflareWire, cloudflareFetch } = buildFetch(
    { api: 'openai-completions', baseUrl: 'https://api.openai.com/v1' },
    options,
  );
  assert.equal(cloudflareWire, false);
  assert.equal(cloudflareFetch, undefined);
});
