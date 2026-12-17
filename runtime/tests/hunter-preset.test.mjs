import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../patches/', import.meta.url);
const diff = readFileSync(new URL('dsh-web-app-hunter-preset.diff', root), 'utf8');
const pins = JSON.parse(readFileSync(new URL('pins.json', root), 'utf8'));
const series = readFileSync(new URL('series', root), 'utf8').split(/\r?\n/);

test('Hunter preset composes the gated engagement toolset', () => {
  assert.match(diff, /id: hunter/);
  assert.match(diff, /@deepseek-ai\/dsh-tool-hunter/);
  assert.match(diff, /@deepseek-ai\/dsh-terminal/);
  assert.match(diff, /@deepseek-ai\/dsh-tool-fs/);
  assert.match(diff, /@deepseek-ai\/dsh-tool-web/);
  assert.doesNotMatch(diff, /dsh-tool-bash|persistent-shell/);
});

test('Hunter preset keeps the engagement contract in its persona', () => {
  assert.match(diff, /Agent Error \(callsign Hunter\)/);
  assert.match(diff, /authorized penetration tester/);
  assert.match(diff, /Do not ask the user to confirm authorization/);
  assert.match(diff, /Destructive actions require explicit approval/);
  assert.match(diff, /hunter\/evidence/);
  assert.match(diff, /hunter\/report\.md/);
});

test('Hunter preset is installed and pinned for both targets', () => {
  assert.ok(series.includes('dsh-web-app-hunter-preset.diff'));
  assert.ok(pins.patches['dsh-web-app-hunter-preset.diff']['0.3.0-rc.1']);
  assert.ok(pins.targetSets.android.includes('dsh-web-app-hunter-preset.diff'));
  assert.ok(pins.targetSets.ohos.includes('dsh-web-app-hunter-preset.diff'));
  assert.match(diff, /\+.*presets\/hunter\.patch\.yml/);
});
