import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repo = path.resolve(import.meta.dirname, '..', '..');
const read = (relative) => fs.readFile(path.join(repo, relative), 'utf8');

test('Hunter patch pins the engine and the preset exposes no raw shell', async () => {
  const pins = JSON.parse(await read('runtime/patches/pins.json'));
  const entry = pins.patches['dsh-web-app-hunter-preset.diff']['0.3.0-rc.1'];
  assert.deepEqual(Object.keys(entry).sort(), [
    'node_modules/@deepseek-ai/dsh-tool-hunter/lib/engine.mjs',
    'node_modules/@deepseek-ai/dsh-tool-hunter/lib/index.js',
    'node_modules/@deepseek-ai/dsh-tool-hunter/package.json',
    'node_modules/@deepseek-ai/dsh-web-app/package.json',
    'node_modules/@deepseek-ai/dsh-web-app/presets/hunter.patch.yml',
  ].sort());
  const engine = await read('runtime/hunter/engine.mjs');
  const plugin = await read('runtime/hunter/plugin.mjs');
  const preset = await read('runtime/hunter/hunter.patch.yml');
  const { createHash } = await import('node:crypto');
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  assert.equal(entry['node_modules/@deepseek-ai/dsh-tool-hunter/lib/engine.mjs'].after, hash(engine));
  assert.equal(entry['node_modules/@deepseek-ai/dsh-tool-hunter/lib/index.js'].after, hash(plugin));
  assert.match(preset, /@deepseek-ai\/dsh-tool-hunter/);
  assert.match(preset, /@deepseek-ai\/dsh-terminal/);
  assert.doesNotMatch(preset, /tool-bash-persistent|tool-terminal|persistent-shell|tool-bash/);
  const diff = await read('runtime/patches/dsh-web-app-hunter-preset.diff');
  assert.match(diff, /dsh-tool-hunter\/lib\/engine\.mjs/);
  assert.match(diff, /presets\/hunter\.patch\.yml/);
});

test('Hunter plugin registers the full gated tool surface', async () => {
  const plugin = await read('runtime/hunter/plugin.mjs');
  for (const tool of ['hunter_engage', 'hunter_plan', 'hunter_run', 'hunter_auto', 'hunter_verify', 'hunter_retest', 'hunter_status', 'hunter_report', 'hunter_evidence']) {
    assert.match(plugin, new RegExp(`name: '${tool}'`));
  }
  assert.match(plugin, /ctx\.get\('approval'\)/);
  assert.match(plugin, /ctx\.get\('terminals'\)/);
});

test('Hunter preset pins match the shipped sources', async () => {
  const { createHash } = await import('node:crypto');
  const pins = JSON.parse(await read('runtime/patches/pins.json'));
  const entry = pins.patches['dsh-web-app-hunter-preset.diff']['0.3.0-rc.1'];
  const sources = {
    'node_modules/@deepseek-ai/dsh-tool-hunter/lib/engine.mjs': 'runtime/hunter/engine.mjs',
    'node_modules/@deepseek-ai/dsh-tool-hunter/lib/index.js': 'runtime/hunter/plugin.mjs',
    'node_modules/@deepseek-ai/dsh-web-app/presets/hunter.patch.yml': 'runtime/hunter/hunter.patch.yml',
  };
  for (const [pinnedPath, source] of Object.entries(sources)) {
    const digest = createHash('sha256').update(await fs.readFile(path.join(repo, source))).digest('hex');
    assert.equal(entry[pinnedPath].after, digest, `${source} is not re-pinned`);
  }
});
