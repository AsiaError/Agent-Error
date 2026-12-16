import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bridge', 'dsh-go-bridge');
const source = await readFile(resolve(root, 'lib', 'companion', 'notes-to-todos.js'), 'utf8');

test('safe background recovery is bounded and uses staged delays', () => {
  assert.match(source, /const SAFE_RECOVERY_LIMIT = 3;/);
  assert.match(source, /const SAFE_RECOVERY_DELAYS_MS = \[1000, 2000, 4000\];/);
  assert.match(source, /export const safeBackgroundRecovery = error/);
  assert.match(source, /export const safeBackgroundRecoveryDelay = attempt/);
});

test('only read-only input steps can schedule transient recovery', () => {
  assert.match(source, /const retryableRead = \['selectInputs', 'readInputs'\]\.includes\(key\) && safeBackgroundRecovery\(error\);/);
  assert.match(source, /Only read\/select work is replayable\./);
  assert.match(source, /A model request, staging operation,/);
  assert.match(source, /or publication is never retried here/);
});

test('stopping the runner clears recovery timers and prevents wakeups', () => {
  assert.match(source, /for \(const timer of recoveryTimers\.values\(\)\) clearTimeout\(timer\);/);
  assert.match(source, /recoveryTimers\.clear\(\); recoveryAttempts\.clear\(\);/);
  assert.match(source, /if \(!closed && !store\.stopping\) store\.wake\(id\);/);
});
