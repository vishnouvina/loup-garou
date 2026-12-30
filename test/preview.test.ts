import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const html = readFileSync(path.resolve(process.cwd(), 'public/preview.html'), 'utf8');
const script = readFileSync(path.resolve(process.cwd(), 'public/preview.js'), 'utf8');
const styles = readFileSync(path.resolve(process.cwd(), 'public/preview.css'), 'utf8');

test('la preview locale expose cinq écrans sans dépendance réseau', () => {
  const tabs = [...html.matchAll(/data-screen="([^"]+)"/g)].map((match) => match[1]);
  const panels = [...html.matchAll(/data-screen-panel="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(tabs, ['join', 'lobby', 'night', 'vote', 'host']);
  assert.deepEqual(panels, tabs);
  assert.match(html, /<link rel="stylesheet" href="styles\.css">/);
  assert.match(html, /<link rel="stylesheet" href="preview\.css">/);
  assert.match(html, /class="icon-sprite"/);
  assert.match(html, /class="players-grid"/);
  assert.match(html, /class="role-landscape"/);
  assert.match(html, /<script src="preview\.js" defer><\/script>/);
  assert.equal((html.match(/<script/g) || []).length, 1);
  assert.match(html, /id="preview-action-note"[^>]*role="status"/);
  assert.doesNotMatch(`${html}\n${script}\n${styles}`, /\bfetch\s*\(|XMLHttpRequest|https?:\/\//);
  assert.doesNotThrow(() => new Function(script));
});

test('la direction Unslop exclut les anciens effets et glyphes décoratifs', () => {
  for (const pattern of [
    /linear-gradient\(/,
    /radial-gradient\(/,
    /drop-shadow\(/,
    /text-shadow:/,
    /backdrop-filter:\s*blur/,
    /animation\s*:/,
    /@keyframes/,
    /text-transform:\s*uppercase/,
    /font-style:\s*italic/,
  ]) assert.doesNotMatch(styles, pattern);
  const tracking = [...styles.matchAll(/letter-spacing:\s*([^;]+)/g)].map((match) => match[1]?.trim() ?? '');
  assert.ok(tracking.every((value) => value === 'normal' || value === '0.08em'));
  assert.doesNotMatch(html, /[☾☀✓✗→†…]/);
  assert.doesNotMatch(html, /class="scene"/);
  assert.doesNotMatch(html, / style="/);
  assert.ok((html.match(/class="room-plaque/g) || []).length >= 3);
  assert.doesNotMatch(html, /village-circle|table-center|Autour de la table/);
  assert.match(html, /<h2>Joueurs<\/h2>/);
  assert.doesNotMatch(html, /<(?:linearGradient|radialGradient)/);
  assert.match(html, /10 cartes · 2 écartées/);
  assert.match(html, /4 \/ 8 profils créés/);
  assert.match(html, /quatre profils supplémentaires/);
  assert.match(html, /data-value="6"/);
  const votePanel = html.split('id="panel-vote"')[1] ?? '';
  const voteContent = votePanel.split('id="panel-host"')[0] ?? '';
  assert.notEqual(voteContent, '');
  assert.match(voteContent, /<h3>Voyante<\/h3>/);
  assert.doesNotMatch(voteContent, /<h3>Simple Villageois<\/h3>/);
});

test('chaque icône de la preview appartient au sprite local', () => {
  const symbols = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((match) => match[1]));
  const uses = [...html.matchAll(/<use href="#([^"]+)"/g)].map((match) => match[1]);
  assert.ok(symbols.size >= 10);
  assert.ok(uses.length >= 10);
  for (const id of symbols) assert.ok(uses.includes(id), `Symbole inutilisé : ${id}`);
  for (const id of uses) assert.ok(symbols.has(id), `Symbole manquant : ${id}`);
});
