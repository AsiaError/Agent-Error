import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../patches/', import.meta.url);
const pins = JSON.parse(readFileSync(new URL('pins.json', root), 'utf8'));
const version = Object.keys(pins.patches['dsh-agent-loop.diff'])[0];

// The ohos chain does not link at 0.3.0-rc.1 upstream (companion patches then ohos patches).
// Any other break means a patch was edited without re-pinning the patch that follows it.
const KNOWN_BREAKS = new Set([
  'ohos|ohos/dsh-agent-loop.diff|node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js',
  'ohos|ohos/dsh-llm-pi-ai.diff|node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js',
]);

test('every patch chain links the pinned before and after hashes', () => {
  const observed = new Set();
  for (const [target, names] of Object.entries(pins.targetSets)) {
    const applied = new Map();
    for (const name of names) {
      const entry = pins.patches[name]?.[version];
      assert.ok(entry, `${name} has no pin for ${version}`);
      for (const [file, pin] of Object.entries(entry)) {
        if (applied.has(file) && applied.get(file) !== pin.before) {
          observed.add(`${target}|${name}|${file}`);
        }
        applied.set(file, pin.after);
      }
    }
  }
  assert.deepEqual([...observed].sort(), [...KNOWN_BREAKS].sort());
});
