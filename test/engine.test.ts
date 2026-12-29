import assert from 'node:assert/strict';
import test from 'node:test';
import { GameEngine, createInitialState } from '../src/engine.js';
import type { GameState, RoleId } from '../src/types.js';

function setup(counts: Partial<Record<RoleId, number>>, playerCount = 6) {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state, undefined, () => 0.42);
  engine.setExpectedPlayers(playerCount);
  const fullCounts = Object.fromEntries(Object.entries({ ...state.roleCounts, ...counts })) as GameState['roleCounts'];
  for (const [roleId, count] of Object.entries(fullCounts)) {
    engine.setRoleCount(roleId as RoleId, count as number);
  }
  const pins: Record<string, string> = {};
  for (let index = 0; index < playerCount; index += 1) {
    const pin = `000${index}`.slice(-4);
    const player = engine.addPlayer(`Joueur ${index + 1}`, null, pin);
    const client = engine.addClient(`Écran ${index + 1}`);
    engine.claimPlayer(client.id, player.id, pin);
    pins[player.id] = pin;
  }
  return { state, engine, pins };
}

function playerByRole(state: GameState, roleId: RoleId) {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  assert.ok(player, `Rôle ${roleId} absent`);
  return player;
}

test('la distribution par défaut contient les 15 cartes demandées', () => {
  const state = createInitialState('TEST');
  assert.equal(Object.values(state.roleCounts).reduce((sum, count) => sum + count, 0), 15);
  assert.equal(state.roleCounts.cupidon, 2);
  assert.equal(state.roleCounts.voleur, 2);
});

test('une nuit simple résout les loups, la Voyante et la Sorcière automatiquement', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 3, sorciere: 1, voleur: 0, voyante: 1 });
  engine.startGame();
  assert.equal(state.phase, 'night');
  assert.equal(state.night?.step, 'loups');

  const wolf = playerByRole(state, 'loup');
  const seer = playerByRole(state, 'voyante');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);

  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: null });
  assert.equal(state.night?.step, 'voyante');
  engine.submitNightAction(seer.id, { type: 'seer', targetId: wolf.id });
  assert.equal(state.night?.step, 'sorciere');
  assert.match(seer.privateNotes.at(-1)?.text ?? '', /Loup-Garou/);
  engine.submitNightAction(witch.id, { type: 'witch', healTargetId: null, poisonTargetId: null });

  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.deepEqual(state.lastNightDeadIds, [victim.id]);
  assert.match(state.narrative.at(-1)?.text ?? '', /Simple Villageois/);
});

test('la potion de guérison sauvegarde la cible des loups', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 4, sorciere: 1, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolf = playerByRole(state, 'loup');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: null });
  assert.equal(state.night?.step, 'sorciere');
  engine.submitNightAction(witch.id, { type: 'witch', healTargetId: victim.id, poisonTargetId: null });
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, true);
  assert.equal(witch.potions.heal, false);
  assert.equal(state.lastNightDeadIds.length, 0);
});

test('les amoureux meurent en chaîne et le Chasseur peut venger sa mort', () => {
  const { state, engine } = setup({ chasseur: 1, cupidon: 1, loup: 1, petite_fille: 0, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  assert.equal(state.night?.step, 'cupid');
  const cupid = playerByRole(state, 'cupidon');
  const hunter = playerByRole(state, 'chasseur');
  const lover = state.players.find((player) => player.roleId === 'villageois');
  const wolf = playerByRole(state, 'loup');
  assert.ok(lover);
  engine.submitNightAction(cupid.id, { type: 'cupid', loverIds: [hunter.id, lover.id] });
  assert.equal(state.night?.step, 'loups');
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: hunter.id, suspectId: null });

  assert.equal(state.phase, 'hunter');
  assert.equal(hunter.alive, false);
  assert.equal(lover.alive, false);
  assert.deepEqual(state.pendingHunters, [hunter.id]);
  engine.submitHunterTarget(hunter.id, wolf.id);
  assert.equal(wolf.alive, false);
  assert.equal(state.phase, 'game_over');
  assert.equal(state.winner, 'village');
});

test('un vote égalitaire n’élimine personne', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  state.phase = 'vote';
  state.day = 2;
  const [first, second, third, fourth] = state.players;
  assert.ok(first && second && third && fourth);
  engine.submitVote(first.id, second.id);
  engine.submitVote(second.id, first.id);
  engine.submitVote(third.id, fourth.id);
  engine.submitVote(fourth.id, third.id);
  engine.masterAdvance();
  assert.equal(state.lastVoteResult?.tie, true);
  assert.equal(state.lastVoteResult?.eliminatedId, null);
  assert.ok(state.players.every((player) => player.alive));
});

test('la Petite Fille espionne et un loup peut la repérer', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 1, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolf = playerByRole(state, 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: girl.id });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: true });
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.equal(girl.alive, false);
  assert.match(girl.privateNotes.at(-1)?.text ?? '', /repérée/);
});

test('le Voleur échange réellement sa carte avec une carte écartée', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 1, voyante: 0 });
  engine.startGame();
  const thief = playerByRole(state, 'voleur');
  const extraRole = state.night?.extraCardRoleIds[0];
  assert.ok(extraRole);
  engine.submitNightAction(thief.id, { type: 'thief', keep: false, extraIndex: 0 });
  assert.equal(thief.roleId, extraRole);
  assert.equal(state.night?.extraCardRoleIds[0], 'voleur');
});

test('la révélation des rôles désactivée reste secrète dans le récit de vote', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  state.settings.revealRoleOnDeath = false;
  const victim = state.players.find((player) => player.roleId === 'villageois');
  const wolf = playerByRole(state, 'loup');
  assert.ok(victim);
  for (const voter of state.players) {
    engine.submitVote(voter.id, voter.id === victim.id ? wolf.id : victim.id);
  }
  assert.equal(state.phase, 'reveal');
  assert.equal(victim.alive, false);
  assert.doesNotMatch(state.narrative.at(-1)?.text ?? '', /Simple Villageois/);
});

test('une Voyante ne peut pas recevoir deux visions en attendant une autre Voyante', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 3, sorciere: 0, voleur: 0, voyante: 2 });
  engine.startGame();
  const wolf = playerByRole(state, 'loup');
  const seers = state.players.filter((player) => player.roleId === 'voyante');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: null });
  engine.submitNightAction(seers[0]!.id, { type: 'seer', targetId: wolf.id });
  const revision = state.revision;
  assert.throws(() => engine.submitNightAction(seers[0]!.id, { type: 'seer', targetId: victim.id }), /Action déjà soumise/);
  assert.equal(seers[0]!.privateNotes.length, 1);
  assert.equal(state.revision, revision);
});

test('le skip maître conserve un vote de loup unanime quand la Petite Fille est absente', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 1, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolf = playerByRole(state, 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: null });
  engine.masterAdvance();
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.equal(girl.alive, true);
});

test('le départage des loups refuse une fausse égalité et ne vole pas l’espionnage', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 1, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  for (const wolf of wolves) engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: null });
  assert.throws(() => engine.resolveWolfTie(victim.id), /vraie égalité/);
  assert.equal(state.night?.skippedIds.includes(girl.id), false);
  engine.masterAdvance();
  assert.equal(victim.alive, false);
  assert.equal(girl.alive, true);
});

test('une vraie égalité de loups peut être tranchée après toutes les actions', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 1, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victims = state.players.filter((player) => player.roleId === 'villageois').slice(0, 2);
  assert.equal(victims.length, 2);
  engine.submitNightAction(wolves[0]!.id, { type: 'wolf', targetId: victims[0]!.id, suspectId: null });
  engine.submitNightAction(wolves[1]!.id, { type: 'wolf', targetId: victims[1]!.id, suspectId: null });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: false });
  assert.deepEqual(new Set(engine.getWolfTieTargets().map((target) => target.targetId)), new Set(victims.map((player) => player.id)));
  assert.throws(() => engine.masterAdvance(), /choisissez la cible/);
  engine.resolveWolfTie(victims[0]!.id);
  assert.equal(victims[0]!.alive, false);
  assert.equal(victims[1]!.alive, true);
});

test('le skip maître applique les amoureux déjà choisis par un Cupidon', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 2, loup: 1, petite_fille: 0, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const cupids = state.players.filter((player) => player.roleId === 'cupidon');
  const villagers = state.players.filter((player) => player.roleId === 'villageois').slice(0, 2);
  engine.submitNightAction(cupids[0]!.id, { type: 'cupid', loverIds: [villagers[0]!.id, villagers[1]!.id] });
  engine.masterAdvance();
  assert.deepEqual(villagers[0]!.lovers, [villagers[1]!.id]);
  assert.deepEqual(villagers[1]!.lovers, [villagers[0]!.id]);
  assert.equal(state.night?.step, 'loups');
});

test('le skip maître conserve la guérison déjà soumise par une Sorcière', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 3, sorciere: 2, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolf = playerByRole(state, 'loup');
  const witches = state.players.filter((player) => player.roleId === 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: null });
  engine.submitNightAction(witches[0]!.id, { type: 'witch', healTargetId: victim.id, poisonTargetId: null });
  engine.masterAdvance();
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, true);
  assert.equal(witches[0]!.potions.heal, false);
  assert.equal(witches[1]!.potions.heal, true);
});

test('la chaîne d’amoureux au vote est tracée et annoncée', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 1, loup: 1, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const cupid = playerByRole(state, 'cupidon');
  const wolf = playerByRole(state, 'loup');
  const lovers = state.players.filter((player) => player.roleId === 'villageois').slice(0, 2);
  engine.submitNightAction(cupid.id, { type: 'cupid', loverIds: [lovers[0]!.id, lovers[1]!.id] });
  engine.masterAdvance();
  assert.equal(state.phase, 'day');
  engine.masterAdvance();
  assert.equal(state.phase, 'vote');
  for (const voter of state.players) {
    engine.submitVote(voter.id, voter.id === lovers[0]!.id ? wolf.id : lovers[0]!.id);
  }
  assert.equal(state.phase, 'reveal');
  assert.deepEqual(new Set(state.lastVoteResult?.deadIds), new Set([lovers[0]!.id, lovers[1]!.id]));
  assert.match(state.narrative.at(-1)?.text ?? '', new RegExp(lovers[1]!.name));
});

test('la Sorcière n’apprend pas que la Petite Fille a été repérée', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 1, villageois: 3, sorciere: 1, voleur: 0, voyante: 0 });
  engine.startGame();
  const wolf = playerByRole(state, 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id, suspectId: girl.id });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: true });
  assert.equal(state.night?.step, 'sorciere');
  assert.deepEqual(engine.getWitchVictimIds(), [victim.id]);
});

test('un profil peut être réattribué quand son ancien écran est hors ligne', () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const player = engine.addPlayer('Alice', null, '1234');
  const oldScreen = engine.addClient('Ancien téléphone');
  const newScreen = engine.addClient('Nouveau téléphone');
  engine.claimPlayer(oldScreen.id, player.id, '1234');
  engine.setClientConnected(oldScreen.id, false);
  engine.claimPlayer(newScreen.id, player.id, '1234');
  assert.equal(oldScreen.playerId, null);
  assert.equal(newScreen.playerId, player.id);
});

test('le Voleur peut conserver son rôle quand une carte est écartée', () => {
  const { state, engine } = setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 1, voyante: 0 }, 6);
  engine.startGame();
  const thief = playerByRole(state, 'voleur');
  assert.equal(state.night?.step, 'thief');
  assert.equal(state.night?.extraCardRoleIds.length, 1);
  engine.submitNightAction(thief.id, { type: 'thief', keep: true, extraIndex: null });
  assert.equal(thief.roleId, 'voleur');
  assert.notEqual(state.night?.step, 'thief');
});
