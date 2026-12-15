import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';

const prefix = process.env.DSH_PREFIX;

test('normal provider retry honors Retry-After beyond the local backoff cap', {
  skip: !prefix && 'Set DSH_PREFIX to the verified runtime package prefix',
}, async () => {
  const source = await readFile(join(resolve(prefix),
    'node_modules/@deepseek-ai/dsh-llm-retry/lib/index.js'), 'utf8');

  // Retry-After is a provider instruction, not a local exponential-backoff
  // delay. The latter defaults to 10 seconds; valid provider windows up to
  // five minutes must still be scheduled in normal mode.
  assert.match(source, /failure\.providerRetryAfterMs > 300000/);
  assert.doesNotMatch(source,
    /failure\.providerRetryAfterMs > policy\.maxDelayMs\)\s*\{\s*if \(policy\.mode === ["']normal["']\) return next\(\)/);
});

test('custom pi-ai provider routes do not inject an automatic retry storm', {
  skip: !prefix && 'Set DSH_PREFIX to the verified runtime package prefix',
}, async () => {
  const source = await readFile(join(resolve(prefix),
    'node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js'), 'utf8');
  const runtime = await readFile(join(resolve(prefix),
    'node_modules/@deepseek-ai/dsh-llm/lib/index.js'), 'utf8');
  assert.match(source,
    /retryPolicy: resolveRetryPolicy\(retryPolicy \?\? \{ mode: \"normal\", maxRetries: 0 \}, `llm-pi-ai: provider \"\$\{provider\}\" retryPolicy`\)/);
  assert.doesNotMatch(source, /retryPolicy: resolveRetryPolicy\(retryPolicy, /);
  assert.doesNotMatch(source, /retryPolicy \?\? \{[^}]*maxRetries: 8/);
  assert.match(runtime, /providerRetryPolicy\(provider\) \?\? resolveRetryPolicy\(\{ mode: \"normal\", maxRetries: 0 \}/);
});
