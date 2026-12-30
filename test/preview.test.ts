import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const html = readFileSync(path.resolve(process.cwd(), 'public/preview.html'), 'utf8');
const script = readFileSync(path.resolve(process.cwd(), 'public/preview.js'), 'utf8');

test('la preview locale expose cinq écrans sans dépendance réseau', () => {
  const tabs = [...html.matchAll(/data-screen="([^"]+)"/g)].map((match) => match[1]);
  const panels = [...html.matchAll(/data-screen-panel="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(tabs, ['join', 'lobby', 'night', 'vote', 'host']);
  assert.deepEqual(panels, tabs);
  assert.match(html, /<link rel="stylesheet" href="styles\.css">/);
  assert.match(html, /<script src="preview\.js" defer><\/script>/);
  assert.equal((html.match(/<script/g) || []).length, 1);
  assert.match(html, /id="preview-action-note"[^>]*role="status"/);
  assert.doesNotMatch(`${html}\n${script}`, /\bfetch\s*\(|XMLHttpRequest|https?:\/\//);
  assert.doesNotThrow(() => new Function(script));
});
