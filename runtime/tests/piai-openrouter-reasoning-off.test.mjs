// An OpenRouter route is a proxy: `reasoning.effort` is forwarded to whatever provider
// serves the model, and a provider that mandates reasoning rejects `effort: "none"`
// with 400 INVALID_REQUEST ("Reasoning is mandatory … cannot be disabled"). The wire
// value may only come from the model catalog, never from a default this client invents.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const prefix = process.env.DSH_TEST_PREFIX ?? process.env.DSH_PREFIX;
const options = { skip: !prefix && 'prepared DSH prefix required' };
let modulePromise;
function api() {
  if (!modulePromise) {
    modulePromise = import(pathToFileURL(resolve(prefix, 'node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js')));
  }
  return modulePromise;
}

// Capture the real request body. The fixed error response avoids a paid API call.
async function body({ thinkingLevelMap, reasoningEffort }) {
  const { stream } = await api();
  const captures = [];
  const result = await stream({
    id: 'synthetic-openrouter-model', name: 'Request capture only',
    api: 'openai-completions', provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1',
    input: ['text'], reasoning: true, contextWindow: 8192, maxTokens: 1024,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
  }, {
    messages: [{ role: 'user', content: 'Capture only.', timestamp: 0 }],
  }, {
    apiKey: 'synthetic-not-a-real-key', maxRetries: 0, maxTokens: 16,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    fetch: async (input, init) => {
      const text = init?.body ?? (input instanceof Request ? await input.text() : undefined);
      captures.push(JSON.parse(text));
      return new Response(JSON.stringify({ error: { message: 'controlled transport capture', type: 'invalid_request_error' } }), {
        status: 400, headers: { 'content-type': 'application/json' },
      });
    },
  }).result();
  assert.equal(result.stopReason, 'error');
  assert.equal(captures.length, 1);
  return captures[0];
}

test('an undeclared off level sends no reasoning field at all', options, async () => {
  const sent = await body({});
  assert.equal('reasoning' in sent, false, 'the client must not invent reasoning.effort');
});

test('an explicitly null off level keeps omitting the field', options, async () => {
  const sent = await body({ thinkingLevelMap: { off: null, low: 'low' } });
  assert.equal('reasoning' in sent, false);
});

test('a catalogued off level is sent verbatim', options, async () => {
  const sent = await body({ thinkingLevelMap: { off: 'none', low: 'low' } });
  assert.deepEqual(sent.reasoning, { effort: 'none' });
});

test('the selected level still maps through the catalog', options, async () => {
  const sent = await body({ thinkingLevelMap: { off: 'none', low: 'low-effort' }, reasoningEffort: 'low' });
  assert.deepEqual(sent.reasoning, { effort: 'low-effort' });
});

test('an explicit off selection never becomes a wire effort', options, async () => {
  const sent = await body({ thinkingLevelMap: { low: 'low' }, reasoningEffort: 'off' });
  assert.equal('reasoning' in sent, false);
});
