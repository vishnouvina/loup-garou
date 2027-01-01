import assert from 'node:assert/strict';
import test from 'node:test';
import { GameEngine, createInitialState } from '../src/engine.js';
import { serializeForClient, serializePublic } from '../src/serialize.js';

test('la sérialisation sépare rôles, tokens et audio du maître', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const master = engine.addClient('Maître');
  const other = engine.addClient('Autre');
  const first = await engine.addPlayer('Alice', null, '1234');
  const second = await engine.addPlayer('Bob', null, '1234');
  await engine.claimPlayer(master.id, first.id, '1234');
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
  state.phase = 'hunter';
  state.pendingHunters = [first.id];
  state.narrative.push({
    id: 'c'.repeat(32), day: 1, phase: 'hunter', text: 'Le Chasseur doit tirer.', createdAt: new Date().toISOString(),
    audioStatus: 'ready', audioFile: `${'c'.repeat(32)}.mp3`, playedBy: [],
  });
  const hiddenHunter = serializeForClient(state, master, engine);
  assert.equal(hiddenHunter.public.phase, 'waiting');
  assert.deepEqual(hiddenHunter.public.pendingHunters, []);
  assert.equal(hiddenHunter.public.narrative.at(-1)?.phase, 'waiting');
  assert.equal(hiddenHunter.public.narrative.at(-1)?.text, 'Une action doit encore être résolue avant que le village ne continue.');
  assert.equal(hiddenHunter.you.hunterPending, true);
  assert.equal(hiddenHunter.you.masterActionPending, false);
  assert.equal(hiddenHunter.you.audioQueue.at(-1)?.text, 'Une action doit encore être résolue avant que le village ne continue.');
  assert.equal(hiddenHunter.you.audioQueue.at(-1)?.audioUrl, null);
  assert.equal(hiddenHunter.you.audioQueue.at(-1)?.status, 'disabled');
  const hiddenOther = serializeForClient(state, other, engine);
  assert.equal(hiddenOther.public.phase, 'waiting');
  assert.equal(hiddenOther.you.masterActionPending, false);
  assert.equal(hiddenOther.you.hunterPending, false);

  state.phase = 'succession';
  state.pendingHunters = [];
  state.pendingMayorSuccessorId = first.id;
  const succession = serializeForClient(state, master, engine);
  assert.equal(succession.public.phase, 'succession');
  assert.equal(succession.public.pendingMayorSuccessorId, first.id);
  assert.equal(succession.you.mayorSuccessionPending, true);
  assert.equal(succession.you.masterActionPending, true);
  assert.equal(serializeForClient(state, other, engine).you.mayorSuccessionPending, false);
});

test('la nuit, la meute et les bulletins restent cachés pendant l’élection du maire', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  state.expectedPlayers = 6;
  state.settings.sharedScreenMode = true;
  state.roleCounts = { chasseur: 0, cupidon: 0, loup: 2, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0, salvateur: 0 };
  for (let index = 0; index < 6; index += 1) await engine.addPlayer(`Joueur ${index}`, null, '1234');
  const client = engine.addClient('Écran loup');
  engine.startGame();

  const wolves = state.players.filter((player) => player.roleId === 'loup');
  assert.equal(wolves.length, 2);
  await engine.claimPlayer(client.id, wolves[0]!.id, '1234');
  let privateState = serializeForClient(state, client, engine);
  assert.deepEqual(privateState.you.wolfAllyIds, []);
  let publicState = serializePublic(state);
  assert.equal(publicState.phase, 'mayor');
  assert.equal(publicState.night, null);
  assert.ok(publicState.players.every((player) => player.revealedRole === null));

  const first = state.players[0];
  const second = state.players[1];
  assert.ok(first && second);
  for (const [index, voter] of state.players.entries()) {
    const targetId = voter.id === second.id ? first.id : second.id;
    engine.submitMayorVote(voter.id, targetId);
    publicState = serializePublic(state);
    assert.deepEqual(publicState.votes, {});
    if (index === 0) assert.equal(publicState.ballotCount, 1);
  }
  assert.equal(publicState.ballotCount, 0);
  assert.equal(publicState.phase, 'night');
  assert.equal(publicState.mayorId, second.id);
  assert.deepEqual(publicState.mayorResults[0]?.votes, {});
  assert.equal(publicState.mayorResults[0]?.voteCounts[second.id], 5);
  assert.equal(publicState.mayorResults[0]?.voteCounts[first.id], 1);
  privateState = serializeForClient(state, client, engine);
  assert.deepEqual(new Set(privateState.you.wolfAllyIds), new Set(wolves.map((player) => player.id)));
});

test('les bulletins nominatifs restent privés après le dépouillement', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const first = await engine.addPlayer('Alice', null, '1234');
  const second = await engine.addPlayer('Bob', null, '1234');
  const client = engine.addClient('Écran Alice');
  await engine.claimPlayer(client.id, first.id, '1234');
  state.phase = 'reveal';
  state.votes = { [first.id]: second.id };
  state.lastVoteResult = {
    day: 1,
    votes: { ...state.votes },
    voteCounts: { [second.id]: 1 },
    eliminatedId: second.id,
    deadIds: [second.id],
    tie: false,
    tieBrokenByMayor: false,
    global: false,
  };

  const publicState = serializePublic(state);
  assert.deepEqual(publicState.votes, {});
  assert.deepEqual(publicState.lastVoteResult?.votes, {});
  assert.deepEqual(publicState.lastVoteResult?.voteCounts, { [second.id]: 1 });
  assert.deepEqual(publicState.lastVoteResult?.deadIds, [second.id]);
  const privateState = serializeForClient(state, client, engine);
  assert.equal(privateState.you.voteTargetId, second.id);
  assert.deepEqual(privateState.public.lastVoteResult?.votes, {});
  assert.deepEqual(state.votes, { [first.id]: second.id });
  assert.deepEqual(state.lastVoteResult?.votes, { [first.id]: second.id });
});
