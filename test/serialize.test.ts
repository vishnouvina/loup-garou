import assert from 'node:assert/strict';
import test from 'node:test';
import { GameEngine, createInitialState } from '../src/engine.js';
import { serializeForClient, serializePublic } from '../src/serialize.js';

test('la sérialisation sépare rôles, tokens et audio du maître', () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const master = engine.addClient('Maître');
  const other = engine.addClient('Autre');
  const first = engine.addPlayer('Alice', null, '1234');
  const second = engine.addPlayer('Bob', null, '1234');
  engine.claimPlayer(master.id, first.id, '1234');
  engine.setMaster(master.id);
  first.roleId = 'loup';
  first.originalRoleId = 'loup';
  second.roleId = 'loup';
  second.originalRoleId = 'loup';
  state.narrative.push({
    id: 'b'.repeat(32), day: 1, phase: 'night', text: 'La meute se réveille.', createdAt: new Date().toISOString(),
    audioStatus: 'ready', audioFile: `${'b'.repeat(32)}.mp3`, playedBy: [],
  });

  const masterState = serializeForClient(state, master, engine);
  const otherState = serializeForClient(state, other, engine);
  assert.equal(masterState.you.audioQueue.length, 1);
  assert.equal(otherState.you.audioQueue.length, 0);
  assert.deepEqual(masterState.you.wolfAllyIds.sort(), [first.id, second.id].sort());
  assert.equal(otherState.you.role, null);
  assert.equal(serializePublic(state).players.every((player) => player.revealedRole === null), true);

  const publicJson = JSON.stringify(serializePublic(state));
  assert.equal(publicJson.includes('pinHash'), false);
  assert.equal(publicJson.includes('pinSalt'), false);
  assert.equal(publicJson.includes('token'), false);
  assert.equal(publicJson.includes('roleId'), false);
  assert.equal(publicJson.includes('audioFile'), false);

  state.settings.revealRoleOnDeath = false;
  state.pendingHunters = [first.id];
  const hiddenHunter = serializeForClient(state, master, engine);
  assert.deepEqual(hiddenHunter.public.pendingHunters, []);
  assert.equal(hiddenHunter.you.hunterPending, true);
});
