import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GameEngine, createInitialState } from '../src/engine.js';
import { DEFAULT_CONFIG, LocalStorage } from '../src/storage.js';
import { CURRENT_RULES_VERSION } from '../src/types.js';

test('la migration convertit les anciens doublons en Villageois et initialise le maire', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const legacy = createInitialState('OLD') as unknown as Record<string, unknown>;
  legacy.roleCounts = { chasseur: 1, cupidon: 2, loup: 2, petite_fille: 2, villageois: 2, sorciere: 2, voleur: 2, voyante: 2 };
  for (const field of ['rulesVersion', 'mayorId', 'pendingMayorSuccessorId', 'successionReturn', 'mayorRound', 'mayorCandidateIds', 'mayorResults', 'villageTieCandidateIds']) {
    delete legacy[field];
  }
  legacy.lastVoteResult = {
    day: 1, votes: { a: 'b', c: 'b' }, eliminatedId: 'b', deadIds: ['b'],
    tie: false, tieBrokenByMayor: false, global: false,
  };
  writeFileSync(storage.stateFile, JSON.stringify(legacy), { mode: 0o600 });

  const loaded = storage.loadState();
  assert.equal(loaded.rulesVersion, CURRENT_RULES_VERSION);
  assert.equal(loaded.roleCounts.cupidon, 1);
  assert.equal(loaded.roleCounts.petite_fille, 1);
  assert.equal(loaded.roleCounts.sorciere, 1);
  assert.equal(loaded.roleCounts.voleur, 1);
  assert.equal(loaded.roleCounts.voyante, 1);
  assert.equal(loaded.roleCounts.salvateur, 0);
  assert.equal(loaded.roleCounts.villageois, 7);
  assert.equal(Object.values(loaded.roleCounts).reduce((sum, count) => sum + count, 0), 15);
  assert.equal(loaded.mayorId, null);
  assert.equal(loaded.pendingMayorSuccessorId, null);
  assert.equal(loaded.successionReturn, 'night');
  assert.deepEqual(loaded.lastVoteResult?.voteCounts, { b: 2 });
  assert.equal(loaded.mayorRound, 1);
  assert.deepEqual(loaded.mayorCandidateIds, []);
  assert.deepEqual(loaded.mayorResults, []);
  assert.deepEqual(loaded.villageTieCandidateIds, []);
});

test('la migration des versions de règles préserve les parties et refuse le futur', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const ongoing = createInitialState('OLD') as unknown as Record<string, unknown>;
  delete ongoing.rulesVersion;
  ongoing.phase = 'day';
  writeFileSync(storage.stateFile, JSON.stringify(ongoing), { mode: 0o600 });
  const loadedOngoing = storage.loadState();
  assert.equal(loadedOngoing.rulesVersion, CURRENT_RULES_VERSION);
  assert.equal(loadedOngoing.phase, 'day');

  const finished = createInitialState('OLD') as unknown as Record<string, unknown>;
  delete finished.rulesVersion;
  finished.phase = 'game_over';
  finished.winner = 'amoureux';
  writeFileSync(storage.stateFile, JSON.stringify(finished), { mode: 0o600 });
  const loadedFinished = storage.loadState();
  assert.equal(loadedFinished.rulesVersion, CURRENT_RULES_VERSION);
  assert.equal(loadedFinished.winner, 'amoureux');

  const future = createInitialState('FUTUR') as unknown as Record<string, unknown>;
  future.rulesVersion = CURRENT_RULES_VERSION + 1;
  writeFileSync(storage.stateFile, JSON.stringify(future), { mode: 0o600 });
  const loadedFuture = storage.loadState();
  assert.equal(loadedFuture.phase, 'lobby');
  assert.equal(loadedFuture.rulesVersion, CURRENT_RULES_VERSION);
  assert.equal(existsSync(`${storage.stateFile}.corrupt`), true);
  assert.match(storage.recoveryWarning ?? '', /illisible/);

  const restarted = createInitialState('RESTART');
  restarted.rulesVersion = 0;
  new GameEngine(restarted).restart();
  assert.equal(restarted.rulesVersion, CURRENT_RULES_VERSION);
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

test('une sauvegarde corrompue est conservée et remplacée par un état neuf', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  writeFileSync(storage.stateFile, '{json-casse', { mode: 0o600 });
  const loaded = storage.loadState();
  assert.equal(loaded.phase, 'lobby');
  assert.deepEqual(loaded.players, []);
  assert.equal(existsSync(`${storage.stateFile}.corrupt`), true);
  assert.equal(readFileSync(`${storage.stateFile}.corrupt`, 'utf8'), '{json-casse');
  assert.match(storage.recoveryWarning ?? '', /game\.json\.corrupt/);
});

test('une configuration corrompue est conservée et remplacée par les valeurs par défaut', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  writeFileSync(storage.configFile, '{json-casse', { mode: 0o600 });
  assert.deepEqual(storage.loadConfig(), DEFAULT_CONFIG);
  assert.equal(existsSync(`${storage.configFile}.corrupt`), true);
  assert.equal(readFileSync(`${storage.configFile}.corrupt`, 'utf8'), '{json-casse');
  assert.match(storage.recoveryWarning ?? '', /config\.json\.corrupt/);
});

test('la migration rétablit tous les champs joueur manquants', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const legacy = createInitialState('OLD') as unknown as Record<string, unknown>;
  legacy.players = [{ id: 'a'.repeat(32), name: 'Ancien', roleId: 'sorciere', originalRoleId: 'sorciere', alive: true }];
  writeFileSync(storage.stateFile, JSON.stringify(legacy), { mode: 0o600 });
  const player = storage.loadState().players[0];
  assert.ok(player);
  assert.deepEqual(player.potions, { heal: true, poison: true });
  assert.equal(player.hasShot, false);
  assert.deepEqual(player.lovers, []);
  assert.deepEqual(player.privateNotes, []);
  assert.deepEqual(player.spyObservations, []);
  assert.equal(player.pinFailures, 0);
  assert.equal(player.pinLockedUntil, null);
  assert.equal(player.pinLastFailureAt, null);
  assert.equal(player.salvateurLastTargetId, null);
  assert.equal(player.salvateurLastNight, 0);
});

test('la migration horodate les anciens échecs PIN pour permettre leur décroissance', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const legacy = createInitialState('OLD') as unknown as Record<string, unknown>;
  const createdAt = '2020-01-01T00:00:00.000Z';
  legacy.players = [{ id: 'a'.repeat(32), name: 'Ancien', pinFailures: 4, createdAt }];
  writeFileSync(storage.stateFile, JSON.stringify(legacy), { mode: 0o600 });
  const player = storage.loadState().players[0];
  assert.ok(player);
  assert.equal(player.pinFailures, 4);
  assert.equal(player.pinLastFailureAt, createdAt);
});

test('les MP3 absents de la chronique sont purgés', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const keptId = 'a'.repeat(32);
  const staleId = 'b'.repeat(32);
  const keptFile = storage.saveAudio(keptId, Buffer.from('keep'));
  const staleFile = storage.saveAudio(staleId, Buffer.from('stale'));
  const state = createInitialState('TEST');
  state.narrative.push({
    id: keptId, day: 1, phase: 'night', text: 'Conservé', createdAt: new Date().toISOString(),
    audioStatus: 'ready', audioFile: keptFile, playedBy: [],
  });
  storage.saveState(state);
  assert.equal(existsSync(path.join(storage.audioDir, keptFile)), true);
  assert.equal(existsSync(path.join(storage.audioDir, staleFile)), false);
});

test('les anciennes photos base64 sont migrées vers des fichiers', (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-storage-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const legacy = createInitialState('OLD') as unknown as Record<string, unknown>;
  const playerId = 'a'.repeat(32);
  const dataUrl = `data:image/png;base64,${Buffer.from('old-photo').toString('base64')}`;
  legacy.players = [{ id: playerId, name: 'Photo', photo: dataUrl }];
  writeFileSync(storage.stateFile, JSON.stringify(legacy), { mode: 0o600 });
  const loaded = storage.loadState();
  assert.equal(loaded.players[0]?.photo, `${playerId}.png`);
  assert.equal(existsSync(path.join(storage.photoDir, `${playerId}.png`)), true);
  assert.equal(readFileSync(storage.stateFile, 'utf8').includes('data:image'), false);
});
