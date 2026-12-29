import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GameEngine, createInitialState } from '../src/engine.js';
import { LocalStorage } from '../src/storage.js';

test('la migration convertit les anciens doublons en Villageois et initialise le maire', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const legacy = createInitialState('OLD') as unknown as Record<string, unknown>;
  legacy.roleCounts = { chasseur: 1, cupidon: 2, loup: 2, petite_fille: 2, villageois: 2, sorciere: 2, voleur: 2, voyante: 2 };
  for (const field of ['mayorId', 'mayorRound', 'mayorCandidateIds', 'mayorResults', 'villageTieCandidateIds']) {
    delete legacy[field];
  }
  writeFileSync(storage.stateFile, JSON.stringify(legacy), { mode: 0o600 });

  const loaded = storage.loadState();
  assert.equal(loaded.roleCounts.cupidon, 1);
  assert.equal(loaded.roleCounts.petite_fille, 1);
  assert.equal(loaded.roleCounts.sorciere, 1);
  assert.equal(loaded.roleCounts.voleur, 1);
  assert.equal(loaded.roleCounts.voyante, 1);
  assert.equal(loaded.roleCounts.villageois, 7);
  assert.equal(Object.values(loaded.roleCounts).reduce((sum, count) => sum + count, 0), 15);
  assert.equal(loaded.mayorId, null);
  assert.equal(loaded.mayorRound, 1);
  assert.deepEqual(loaded.mayorCandidateIds, []);
  assert.deepEqual(loaded.mayorResults, []);
  assert.deepEqual(loaded.villageTieCandidateIds, []);
});

test('le redémarrage normalise une ancienne partie qui n’est pas dans le salon', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const legacy = createInitialState('OLD') as unknown as Record<string, unknown>;
  legacy.phase = 'game_over';
  legacy.roleCounts = { chasseur: 1, cupidon: 2, loup: 2, petite_fille: 2, villageois: 2, sorciere: 2, voleur: 2, voyante: 2 };
  writeFileSync(storage.stateFile, JSON.stringify(legacy), { mode: 0o600 });

  const loaded = storage.loadState();
  assert.equal(loaded.roleCounts.cupidon, 2);
  const engine = new GameEngine(loaded);
  engine.restart();
  assert.equal(engine.state.phase, 'lobby');
  assert.equal(engine.state.roleCounts.cupidon, 1);
  assert.equal(engine.state.roleCounts.villageois, 7);
  assert.equal(Object.values(engine.state.roleCounts).reduce((sum, count) => sum + count, 0), 15);
});
