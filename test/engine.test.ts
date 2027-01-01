import assert from 'node:assert/strict';
import test from 'node:test';
import { GameEngine, GameError, createInitialState } from '../src/engine.js';
import { serializeForClient, serializePublic } from '../src/serialize.js';
import { normalizeRoleCounts } from '../src/roles.js';
import type { GameState, NightAction, Player, RoleId, Winner } from '../src/types.js';

async function setup(counts: Partial<Record<RoleId, number>>, playerCount = 6, onChange?: (state: GameState) => void) {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state, {
    onChange: () => onChange?.(state),
    onNarrative: () => undefined,
  }, () => 0.42);
  engine.setExpectedPlayers(playerCount);
  const fullCounts = Object.fromEntries(Object.entries({ ...state.roleCounts, salvateur: 0, ...counts })) as GameState['roleCounts'];
  for (const [roleId, count] of Object.entries(fullCounts)) {
    engine.setRoleCount(roleId as RoleId, count as number);
  }
  const pins: Record<string, string> = {};
  for (let index = 0; index < playerCount; index += 1) {
    const pin = `000${index}`.slice(-4);
    const player = await engine.addPlayer(`Joueur ${index + 1}`, null, pin);
    const client = engine.addClient(`Écran ${index + 1}`);
    await engine.claimPlayer(client.id, player.id, pin);
    pins[player.id] = pin;
  }
  return { state, engine, pins };
}

function playerByRole(state: GameState, roleId: RoleId) {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  assert.ok(player, `Rôle ${roleId} absent`);
  return player;
}

function currentWinner(engine: GameEngine): Winner | null {
  return (engine as unknown as { determineWinner(): Winner | null }).determineWinner();
}

function startGameAndElectMayor(state: GameState, engine: GameEngine, keepMayor = false): void {
  engine.startGame();
  assert.equal(state.phase, 'mayor');
  const candidate = state.players[0];
  const other = state.players[1];
  assert.ok(candidate && other);
  for (const voter of state.players) {
    engine.submitMayorVote(voter.id, voter.id === candidate.id ? other.id : candidate.id);
  }
  assert.equal(state.mayorId, candidate.id);
  assert.equal(state.phase, 'night');
  if (!keepMayor) state.mayorId = null;
}

test('le maître ne peut pas être retiré pendant une partie', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const master = engine.addClient('Maître');
  engine.setMaster(master.id);
  state.phase = 'mayor';
  assert.throws(() => engine.setMaster(null), /doit rester désigné/);
  assert.equal(state.masterClientId, master.id);
});

test('le maître ne peut pas être transféré à un écran hors ligne pendant une partie', () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const master = engine.addClient('Maître');
  const offline = engine.addClient('Hors ligne');
  engine.setMaster(master.id);
  engine.setClientConnected(offline.id, false);
  state.phase = 'night';
  assert.throws(() => engine.setMaster(offline.id), /doit être connecté/);
  assert.equal(state.masterClientId, master.id);
  state.phase = 'lobby';
  assert.doesNotThrow(() => engine.setMaster(offline.id));
});

test('le redémarrage ajuste le paquet au nombre de profils', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  engine.setSettings({ sharedScreenMode: true });
  for (let index = 0; index < 6; index += 1) await engine.addPlayer(`Joueur ${index}`, null, '1234');
  engine.restart();
  assert.equal(state.expectedPlayers, 6);
  assert.equal(Object.values(state.roleCounts).reduce((sum, count) => sum + count, 0), 8);
  assert.ok(state.roleCounts.villageois >= 2);
  assert.ok(state.roleCounts.chasseur + state.roleCounts.cupidon + state.roleCounts.petite_fille + state.roleCounts.sorciere + state.roleCounts.voleur + state.roleCounts.voyante + state.roleCounts.salvateur > 0);
  assert.doesNotThrow(() => engine.startGame());
  assert.equal(state.phase, 'mayor');
});

test('le redémarrage conserve au moins un loup et un joueur du village', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  engine.setSettings({ sharedScreenMode: true });
  state.roleCounts = { chasseur: 0, cupidon: 0, loup: 18, petite_fille: 0, villageois: 1, sorciere: 0, voleur: 0, voyante: 0, salvateur: 0 };
  for (let index = 0; index < 6; index += 1) await engine.addPlayer(`Joueur ${index}`, null, '1234');
  engine.restart();
  assert.equal(Object.values(state.roleCounts).reduce((sum, count) => sum + count, 0), 8);
  assert.ok(state.roleCounts.loup > 0);
  assert.ok(state.roleCounts.loup < 8);
  assert.doesNotThrow(() => engine.startGame());
});

test('la distribution par défaut contient 15 cartes avec des rôles spéciaux uniques', async () => {
  const state = createInitialState('TEST');
  assert.equal(Object.values(state.roleCounts).reduce((sum, count) => sum + count, 0), 15);
  assert.equal(state.roleCounts.cupidon, 1);
  assert.equal(state.roleCounts.voleur, 1);
  assert.equal(state.roleCounts.villageois, 6);
  assert.equal(state.roleCounts.salvateur, 1);
});

test('seuls les Loups-Garous et les Villageois peuvent être empilés', async () => {
  const engine = new GameEngine(createInitialState('TEST'));
  assert.throws(() => engine.setRoleCount('cupidon', 2), /une seule carte/);
  assert.throws(() => engine.setRoleCount('sorciere', 2), /une seule carte/);
  assert.throws(() => engine.setRoleCount('salvateur', 2), /une seule carte/);
  engine.setRoleCount('loup', 3);
  engine.setRoleCount('villageois', 8);
  assert.equal(engine.state.roleCounts.loup, 3);
  assert.equal(engine.state.roleCounts.villageois, 8);
});

test('la normalisation convertit les excès en loups si les Villageois sont plafonnés', () => {
  const normalized = normalizeRoleCounts({ chasseur: 0, cupidon: 2, loup: 0, petite_fille: 0, villageois: 18, sorciere: 0, voleur: 0, voyante: 0, salvateur: 0 });
  assert.equal(normalized.cupidon, 1);
  assert.equal(normalized.villageois, 18);
  assert.equal(normalized.loup, 1);
  assert.equal(Object.values(normalized).reduce((sum, count) => sum + count, 0), 20);
});

test('le maire est élu avant la première nuit et un second tour peut le départager', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  assert.equal(state.phase, 'mayor');
  const [first, second, third, fourth, fifth, sixth] = state.players;
  assert.ok(first && second && third && fourth && fifth && sixth);
  const firstRound = [second.id, first.id, first.id, second.id, first.id, second.id];
  state.players.forEach((player, index) => engine.submitMayorVote(player.id, firstRound[index]!));
  assert.equal(state.phase, 'mayor');
  assert.equal(state.mayorRound, 2);
  assert.deepEqual(new Set(state.mayorCandidateIds), new Set([first.id, second.id]));
  const secondRound = [second.id, first.id, first.id, first.id, first.id, first.id];
  state.players.forEach((player, index) => engine.submitMayorVote(player.id, secondRound[index]!));
  assert.equal(state.mayorId, first.id);
  assert.equal(state.phase, 'night');
  assert.equal(state.mayorResults.length, 2);
  assert.equal(state.mayorResults[0]?.tie, true);
  assert.equal(state.mayorResults[1]?.mayorId, first.id);
});

test('deux égalités à l’élection du maire commencent la nuit sans maire', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  engine.startGame();
  const [first, second, third, fourth, fifth, sixth] = state.players;
  assert.ok(first && second && third && fourth && fifth && sixth);
  const ballots = [second.id, first.id, first.id, second.id, first.id, second.id];
  state.players.forEach((player, index) => engine.submitMayorVote(player.id, ballots[index]!));
  assert.equal(state.mayorRound, 2);
  state.players.forEach((player, index) => engine.submitMayorVote(player.id, ballots[index]!));
  assert.equal(state.mayorId, null);
  assert.equal(state.phase, 'night');
  assert.equal(state.mayorResults.length, 2);
});

test('le vote du maire compte double dans les comptes du village', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine, true);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  const [mayor, first, second, third, fourth, fifth] = state.players;
  assert.ok(mayor && first && second && third && fourth && fifth);
  const ballots = [first.id, second.id, first.id, second.id, first.id, second.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, ballots[index]!));

  assert.equal(first.alive, false);
  assert.equal(state.lastVoteResult?.eliminatedId, first.id);
  assert.equal(state.lastVoteResult?.voteCounts[first.id], 4);
  assert.equal(state.lastVoteResult?.voteCounts[second.id], 3);
  assert.equal(state.lastVoteResult?.tie, false);
  assert.equal(state.lastVoteResult?.tieBrokenByMayor, false);
});

test('le bulletin du maire départage une égalité lorsqu’il vise un ex æquo', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine, true);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  const [mayor, first, second, third, fourth, fifth] = state.players;
  assert.ok(mayor && first && second && third && fourth && fifth);
  const ballots = [first.id, second.id, first.id, second.id, second.id, third.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, ballots[index]!));

  assert.equal(first.alive, false);
  assert.equal(state.lastVoteResult?.eliminatedId, first.id);
  assert.equal(state.lastVoteResult?.voteCounts[first.id], 3);
  assert.equal(state.lastVoteResult?.voteCounts[second.id], 3);
  assert.equal(state.lastVoteResult?.voteCounts[third.id], 1);
  assert.equal(state.lastVoteResult?.tie, true);
  assert.equal(state.lastVoteResult?.tieBrokenByMayor, true);
  assert.deepEqual(state.villageTieCandidateIds, []);
});

test('le bulletin du maire hors des ex æquo ouvre un second vote', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 6, sorciere: 0, voleur: 0, voyante: 0 }, 7);
  startGameAndElectMayor(state, engine, true);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  const [mayor, first, second, third, fourth, fifth, sixth] = state.players;
  assert.ok(mayor && first && second && third && fourth && fifth && sixth);
  const ballots = [third.id, second.id, first.id, first.id, first.id, second.id, second.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, ballots[index]!));

  assert.equal(state.phase, 'vote');
  assert.deepEqual(new Set(state.villageTieCandidateIds), new Set([first.id, second.id]));
  assert.deepEqual(state.votes, {});
  assert.ok(state.players.every((player) => player.alive));
  assert.throws(() => engine.submitVote(mayor.id, third.id), /Choisissez un joueur ex æquo/);
});

test('un second vote peut départager les joueurs ex æquo', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  state.mayorId = null;
  const [mayor, first, second, third, fourth, fifth] = state.players;
  assert.ok(mayor && first && second && third && fourth && fifth);
  const firstBallots = [first.id, second.id, first.id, second.id, first.id, second.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, firstBallots[index]!));
  assert.deepEqual(new Set(state.villageTieCandidateIds), new Set([first.id, second.id]));
  assert.throws(() => engine.masterGlobalVote(null), /Le second vote doit d’abord être terminé/);

  const secondBallots = [first.id, second.id, first.id, second.id, second.id, second.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, secondBallots[index]!));
  assert.equal(second.alive, false);
  assert.equal(state.lastVoteResult?.eliminatedId, second.id);
  assert.equal(state.lastVoteResult?.voteCounts[first.id], 2);
  assert.equal(state.lastVoteResult?.voteCounts[second.id], 4);
  assert.equal(state.lastVoteResult?.tie, false);
  assert.deepEqual(state.villageTieCandidateIds, []);
});

test('le maître peut clore un second vote à égalité sans élimination', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  state.mayorId = null;
  const [mayor, first, second, third, fourth, fifth] = state.players;
  assert.ok(mayor && first && second && third && fourth && fifth);
  const ballots = [first.id, second.id, first.id, second.id, first.id, second.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, ballots[index]!));
  assert.equal(state.villageTieCandidateIds.length, 2);
  engine.masterSkipVillageTie();
  assert.equal(state.lastVoteResult?.eliminatedId, null);
  assert.equal(state.lastVoteResult?.tie, true);
  assert.deepEqual(state.villageTieCandidateIds, []);
  assert.notEqual(state.phase, 'vote');
  assert.ok(state.players.every((player) => player.alive));
});

test('sans maire, une égalité persistante après le second vote n’élimine personne', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  state.mayorId = null;
  const [mayor, first, second, third, fourth, fifth] = state.players;
  assert.ok(mayor && first && second && third && fourth && fifth);
  const ballots = [first.id, second.id, first.id, second.id, first.id, second.id];
  state.players.forEach((player, index) => engine.submitVote(player.id, ballots[index]!));

  assert.equal(state.phase, 'vote');
  assert.deepEqual(new Set(state.villageTieCandidateIds), new Set([first.id, second.id]));
  assert.deepEqual(state.votes, {});

  state.players.forEach((player, index) => engine.submitVote(player.id, ballots[index]!));
  assert.equal(state.lastVoteResult?.eliminatedId, null);
  assert.equal(state.lastVoteResult?.tie, true);
  assert.equal(state.lastVoteResult?.tieBrokenByMayor, false);
  assert.equal(state.phase, 'reveal');
  assert.deepEqual(state.villageTieCandidateIds, []);
  assert.ok(state.players.every((player) => player.alive));
});

test('le maire éliminé pendant la nuit désigne son successeur avant le jour', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const previous = state.players.find((player) => player.roleId === 'villageois');
  const successor = state.players.find((player) => player.roleId === 'villageois' && player.id !== previous?.id);
  assert.ok(previous && successor);
  state.mayorId = previous.id;

  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: previous.id });
  assert.equal(previous.alive, false);
  assert.equal(state.phase, 'succession');
  assert.equal(state.pendingMayorSuccessorId, previous.id);
  assert.equal(state.night, null);
  assert.throws(() => engine.submitMayorSuccessor(successor.id, previous.id), /Ce maire ne peut pas désigner/);

  engine.submitMayorSuccessor(previous.id, successor.id);
  assert.equal(state.phase, 'day');
  assert.equal(state.mayorId, successor.id);
  assert.equal(state.pendingMayorSuccessorId, null);
  assert.equal(state.narrative.some((item) => item.text.includes(previous.name) && item.text.includes(successor.name) && item.text.includes('nouveau maire')), true);
});

test('la succession du maire attend la fin du tir obligatoire du Chasseur', async () => {
  const { state, engine } = await setup({ chasseur: 1, cupidon: 0, loup: 1, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  const hunter = playerByRole(state, 'chasseur');
  const target = state.players.find((player) => player.roleId === 'villageois');
  const successor = state.players.find((player) => player.roleId === 'villageois' && player.id !== target?.id);
  assert.ok(target && successor);
  state.mayorId = hunter.id;
  for (const voter of state.players) {
    engine.submitVote(voter.id, voter.id === hunter.id ? target.id : hunter.id);
  }

  assert.equal(state.phase, 'hunter');
  assert.deepEqual(state.pendingHunters, [hunter.id]);
  assert.equal(state.pendingMayorSuccessorId, hunter.id);
  engine.submitHunterTarget(hunter.id, target.id);
  assert.equal(target.alive, false);
  assert.equal(state.phase, 'succession');
  assert.equal(state.pendingMayorSuccessorId, hunter.id);
  assert.deepEqual(new Set(state.lastVoteResult?.deadIds), new Set([hunter.id, target.id]));

  engine.submitMayorSuccessor(hunter.id, successor.id);
  assert.equal(state.phase, 'reveal');
  assert.equal(state.mayorId, successor.id);
  assert.equal(state.pendingMayorSuccessorId, null);
});

test('une nuit simple résout les loups, la Voyante et la Sorcière automatiquement', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 3, sorciere: 1, voleur: 0, voyante: 1 });
  startGameAndElectMayor(state, engine);
  assert.equal(state.phase, 'night');
  assert.equal(state.night?.step, 'voyante');

  const wolf = playerByRole(state, 'loup');
  const seer = playerByRole(state, 'voyante');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);

  engine.submitNightAction(seer.id, { type: 'seer', targetId: wolf.id });
  assert.equal(state.night?.step, 'loups');
  assert.match(seer.privateNotes.at(-1)?.text ?? '', /Loup-Garou/);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.night?.step, 'sorciere');
  engine.submitNightAction(witch.id, { type: 'witch', healTargetId: null, poisonTargetId: null });

  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.deepEqual(state.lastNightDeadIds, [victim.id]);
  assert.match(state.narrative.at(-1)?.text ?? '', /Simple Villageois/);
});

test('la potion de guérison sauvegarde la cible des loups', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 4, sorciere: 1, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.night?.step, 'sorciere');
  engine.submitNightAction(witch.id, { type: 'witch', healTargetId: victim.id, poisonTargetId: null });
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, true);
  assert.equal(witch.potions.heal, false);
  assert.equal(state.lastNightDeadIds.length, 0);
});

test('les amoureux meurent en chaîne et le Chasseur peut venger sa mort', async () => {
  const { state, engine } = await setup({ chasseur: 1, cupidon: 1, loup: 1, petite_fille: 0, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  assert.equal(state.night?.step, 'cupid');
  const cupid = playerByRole(state, 'cupidon');
  const hunter = playerByRole(state, 'chasseur');
  const lover = state.players.find((player) => player.roleId === 'villageois');
  const wolf = playerByRole(state, 'loup');
  assert.ok(lover);
  engine.submitNightAction(cupid.id, { type: 'cupid', loverIds: [hunter.id, lover.id] });
  assert.equal(state.night?.step, 'loups');
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: hunter.id });

  assert.equal(state.phase, 'hunter');
  assert.equal(hunter.alive, false);
  assert.equal(lover.alive, false);
  assert.deepEqual(state.pendingHunters, [hunter.id]);
  engine.submitHunterTarget(hunter.id, wolf.id);
  assert.equal(wolf.alive, false);
  assert.equal(state.phase, 'game_over');
  assert.equal(state.winner, 'village');
});

test('seule une paire mixte loup-villageois remporte la victoire des amoureux', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const villagers = state.players.filter((player) => player.roleId === 'villageois');
  assert.equal(wolves.length, 2);
  assert.equal(villagers.length, 4);
  const firstWolf = wolves[0]!;
  const secondWolf = wolves[1]!;
  const firstVillager = villagers[0]!;
  const secondVillager = villagers[1]!;
  const isolate = (...players: Player[]) => {
    for (const player of state.players) {
      player.alive = players.includes(player);
      player.lovers = [];
    }
  };
  const link = (first: Player, second: Player) => {
    first.lovers = [second.id];
    second.lovers = [first.id];
  };

  isolate(firstWolf, firstVillager);
  link(firstWolf, firstVillager);
  assert.equal(currentWinner(engine), 'amoureux');

  isolate(firstVillager, secondVillager);
  link(firstVillager, secondVillager);
  assert.equal(currentWinner(engine), 'village');

  isolate(firstWolf, secondWolf);
  link(firstWolf, secondWolf);
  assert.equal(currentWinner(engine), 'loups');
});

test('les loups gagnent au dernier Villageois et non à la parité numérique', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const villagers = state.players.filter((player) => player.roleId === 'villageois');
  assert.equal(villagers.length, 4);
  for (const player of villagers.slice(2)) player.alive = false;
  assert.equal(currentWinner(engine), null);

  villagers[0]!.alive = false;
  assert.equal(currentWinner(engine), null);

  villagers[1]!.alive = false;
  assert.equal(currentWinner(engine), 'loups');
  const internals = engine as unknown as { applyWinnerIfAny(): boolean; commit(): void };
  assert.equal(internals.applyWinnerIfAny(), true);
  internals.commit();
  assert.equal(state.winner, 'loups');
  assert.equal(state.phase, 'game_over');
  assert.match(state.narrative.at(-1)?.text ?? '', /dernier Villageois/);
  assert.doesNotMatch(state.narrative.at(-1)?.text ?? '', /aussi nombreuse/);
});

test('la vengeance nocturne reste neutre quand le rôle du Chasseur est secret', async () => {
  const { state, engine } = await setup({ chasseur: 1, cupidon: 1, loup: 1, petite_fille: 0, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.settings.revealRoleOnDeath = false;
  const hunter = playerByRole(state, 'chasseur');
  const cupid = playerByRole(state, 'cupidon');
  const wolf = playerByRole(state, 'loup');
  const lover = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(lover);
  engine.submitNightAction(cupid.id, { type: 'cupid', loverIds: [hunter.id, lover.id] });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: hunter.id });

  assert.equal(state.phase, 'hunter');
  const publicState = serializePublic(state);
  assert.equal(publicState.phase, 'waiting');
  assert.equal(publicState.night, null);
  assert.deepEqual(publicState.pendingHunters, []);
  assert.equal(publicState.narrative.at(-1)?.phase, 'waiting');
  assert.equal(publicState.narrative.at(-1)?.text, 'Une action doit encore être résolue avant que le village ne continue.');
  assert.equal(JSON.stringify(publicState).includes('Chasseur'), false);

  const hunterClient = state.clients.find((client) => client.playerId === hunter.id);
  assert.ok(hunterClient);
  const hunterView = serializeForClient(state, hunterClient, engine);
  assert.equal(hunterView.you.hunterPending, true);
  assert.equal(hunterView.public.phase, 'waiting');
  const otherPlayer = state.players.find((player) => player.id !== hunter.id);
  assert.ok(otherPlayer);
  assert.throws(() => engine.submitHunterTarget(otherPlayer.id, null as unknown as string), /Aucune action ne vous attend maintenant/);
  const master = state.clients.find((client) => client.id !== hunterClient.id);
  assert.ok(master);
  engine.setMaster(master.id);
  const masterView = serializeForClient(state, master, engine);
  assert.equal(masterView.you.masterActionPending, false);
  assert.equal(masterView.you.audioQueue.at(-1)?.text, 'Une action doit encore être résolue avant que le village ne continue.');

  const shotTarget = state.players.find((player) => player.alive && player.roleId === 'villageois' && player.id !== lover.id);
  assert.ok(shotTarget);
  engine.submitHunterTarget(hunter.id, shotTarget.id);
  assert.equal(state.phase, 'day');
  assert.equal(shotTarget.alive, false);
  assert.equal(state.narrative.some((item) => item.text === `${shotTarget.name} est éliminé.`), true);
  assert.equal(state.narrative.some((item) => item.text.includes('coup de feu')), false);
  assert.equal(JSON.stringify(serializePublic(state)).includes('Chasseur'), false);
});

test('la vengeance après un vote reste neutre quand le rôle du Chasseur est secret', async () => {
  const { state, engine } = await setup({ chasseur: 1, cupidon: 0, loup: 1, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.settings.revealRoleOnDeath = false;
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  const hunter = playerByRole(state, 'chasseur');
  const other = state.players.find((player) => player.id !== hunter.id);
  assert.ok(other);
  for (const voter of state.players) {
    engine.submitVote(voter.id, voter.id === hunter.id ? other.id : hunter.id);
  }

  assert.equal(state.phase, 'hunter');
  const publicState = serializePublic(state);
  assert.equal(publicState.phase, 'waiting');
  assert.equal(publicState.narrative.at(-1)?.phase, 'waiting');
  assert.equal(publicState.narrative.at(-1)?.text, 'Une action doit encore être résolue avant que le village ne continue.');
  assert.equal(JSON.stringify(publicState).includes('Chasseur'), false);
  assert.throws(() => engine.submitHunterTarget(hunter.id, null as unknown as string), /Choisissez un autre joueur vivant/);
  assert.throws(() => engine.masterAdvance(), /son tir ne peut pas être passé/);
  const shotTarget = state.players.find((player) => player.alive && player.roleId === 'villageois');
  assert.ok(shotTarget);
  engine.submitHunterTarget(hunter.id, shotTarget.id);
  assert.equal(shotTarget.alive, false);
  assert.equal(state.phase, 'reveal');
});

test('le maître peut annoncer une élimination globale sans bulletins individuels', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  const target = state.players[2];
  const first = state.players[0];
  const second = state.players[1];
  assert.ok(target && first && second);
  engine.submitVote(first.id, second.id);
  engine.submitVote(second.id, target.id);
  engine.masterGlobalVote(target.id);
  assert.equal(target.alive, false);
  assert.equal(state.phase, 'reveal');
  assert.equal(state.lastVoteResult?.global, true);
  assert.equal(state.lastVoteResult?.eliminatedId, target.id);
  assert.deepEqual(state.lastVoteResult?.votes, {});
  assert.deepEqual(state.votes, {});
  assert.deepEqual(serializePublic(state).votes, {});
  assert.equal(serializePublic(state).ballotCount, 0);
  assert.match(state.narrative.at(-1)?.text ?? '', /Le vote global désigne/);
});

test('le maître peut annoncer un vote global sans élimination', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  engine.masterGlobalVote(null);
  assert.equal(state.phase, 'reveal');
  assert.equal(state.lastVoteResult?.global, true);
  assert.equal(state.lastVoteResult?.eliminatedId, null);
  assert.ok(state.players.every((player) => player.alive));
  assert.match(state.narrative.at(-1)?.text ?? '', /Le vote global ne désigne personne/);
});

test('sans maire, un vote égalitaire n’élimine personne', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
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

test('la Petite Fille ouvre et ferme les yeux sans suspect ni mort dédiée', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 1, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(girl.id, { type: 'spy', enabled: true });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: false });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: true });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.equal(girl.alive, true);
  assert.match(girl.privateNotes.at(-1)?.text ?? '', new RegExp(victim.name));
});

test('la Petite Fille voit les votes en direct et conserve ce déjà vu en fermant les yeux', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 1, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victims = state.players.filter((player) => player.roleId === 'villageois').slice(0, 2);
  const client = state.clients.find((candidate) => candidate.playerId === girl.id);
  assert.ok(client);
  engine.submitNightAction(wolves[0]!.id, { type: 'wolf', targetId: victims[0]!.id });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: true });

  let view = serializeForClient(state, client, engine).you;
  assert.equal(view.spyEnabled, true);
  assert.equal(view.wolfVotes.length, 1);
  assert.equal(view.spyObservations.length, 1);
  engine.submitNightAction(girl.id, { type: 'spy', enabled: false });
  view = serializeForClient(state, client, engine).you;
  assert.equal(view.spyEnabled, false);
  assert.equal(view.spyObservations.length, 1);

  engine.submitNightAction(wolves[1]!.id, { type: 'wolf', targetId: victims[1]!.id });
  view = serializeForClient(state, client, engine).you;
  assert.equal(view.spyObservations.length, 1);
  engine.resolveWolfTie(victims[1]!.id);
  assert.equal(girl.alive, true);
  assert.match(girl.privateNotes.at(-1)?.text ?? '', new RegExp(victims[0]!.name));
});

test('le Voleur échange réellement sa carte avec une carte écartée', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 1, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const thief = playerByRole(state, 'voleur');
  const extraRole = state.night?.extraCardRoleIds[0];
  assert.ok(extraRole);
  engine.submitNightAction(thief.id, { type: 'thief', keep: false, extraIndex: 0 });
  assert.equal(thief.roleId, extraRole);
  assert.equal(state.night?.extraCardRoleIds[0], 'voleur');
});

test('la révélation des rôles désactivée reste secrète dans le récit de vote', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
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

test('un loup ne peut pas voter deux fois pendant que sa meute délibère', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const victims = state.players.filter((player) => player.roleId === 'villageois').slice(0, 2);
  engine.submitNightAction(wolves[0]!.id, { type: 'wolf', targetId: victims[0]!.id });
  const revision = state.revision;
  assert.throws(() => engine.submitNightAction(wolves[0]!.id, { type: 'wolf', targetId: victims[1]!.id }), /Action déjà soumise/);
  assert.equal(state.revision, revision);
  assert.equal(state.night?.actions[wolves[0]!.id]?.type, 'wolf');
  engine.submitNightAction(wolves[1]!.id, { type: 'wolf', targetId: victims[0]!.id });
  assert.equal(victims[0]!.alive, false);
});

test('la Petite Fille ne bloque pas la résolution du vote des loups', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 1, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.equal(girl.alive, true);
});

test('le départage des loups refuse un vote non unanime sans toucher à la Petite Fille', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 1, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolves[0]!.id, { type: 'wolf', targetId: victim.id });
  assert.throws(() => engine.resolveWolfTie(victim.id), /vraie égalité/);
  assert.equal(state.night?.skippedIds.includes(girl.id), false);
  engine.submitNightAction(wolves[1]!.id, { type: 'wolf', targetId: victim.id });
  assert.equal(victim.alive, false);
  assert.equal(girl.alive, true);
});

test('une vraie égalité de loups peut être tranchée après toutes les actions', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 2, petite_fille: 1, villageois: 3, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolves = state.players.filter((player) => player.roleId === 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const victims = state.players.filter((player) => player.roleId === 'villageois').slice(0, 2);
  assert.equal(victims.length, 2);
  engine.submitNightAction(wolves[0]!.id, { type: 'wolf', targetId: victims[0]!.id });
  engine.submitNightAction(wolves[1]!.id, { type: 'wolf', targetId: victims[1]!.id });
  engine.submitNightAction(girl.id, { type: 'spy', enabled: false });
  assert.deepEqual(new Set(engine.getWolfTieTargets().map((target) => target.targetId)), new Set(victims.map((player) => player.id)));
  assert.throws(() => engine.masterAdvance(), /choisissez la cible/);
  engine.resolveWolfTie(victims[0]!.id);
  assert.equal(victims[0]!.alive, false);
  assert.equal(victims[1]!.alive, true);
});

test('le skip maître passe un Cupidon unique sans créer de liens', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 1, loup: 1, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  engine.masterAdvance();
  assert.ok(state.players.every((player) => player.lovers.length === 0));
  assert.equal(state.night?.step, 'loups');
});

test('le skip maître passe une Sorcière unique sans consommer ses potions', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 4, sorciere: 1, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  engine.masterAdvance();
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.equal(witch.potions.heal, true);
  assert.equal(witch.potions.poison, true);
});

test('la chaîne d’amoureux au vote est tracée et annoncée', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 1, loup: 1, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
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

test('la Sorcière unique ne connaît que la cible principale des loups', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 1, villageois: 3, sorciere: 1, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const girl = playerByRole(state, 'petite_fille');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  engine.submitNightAction(girl.id, { type: 'spy', enabled: true });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.night?.step, 'sorciere');
  assert.deepEqual(engine.getWitchVictimIds(), [victim.id]);
  engine.submitNightAction(witch.id, { type: 'witch', healTargetId: null, poisonTargetId: null });
  assert.equal(girl.alive, true);
});

test('un profil peut être réattribué quand son ancien écran est hors ligne', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const player = await engine.addPlayer('Alice', null, '1234');
  const oldScreen = engine.addClient('Ancien téléphone');
  const newScreen = engine.addClient('Nouveau téléphone');
  await engine.claimPlayer(oldScreen.id, player.id, '1234');
  engine.setClientConnected(oldScreen.id, false);
  await engine.claimPlayer(newScreen.id, player.id, '1234');
  assert.equal(oldScreen.playerId, null);
  assert.equal(newScreen.playerId, player.id);
});

test('le PIN se verrouille après cinq échecs et se réinitialise au salon', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const player = await engine.addPlayer('Alice', null, '1234');
  const client = engine.addClient('Téléphone');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await assert.rejects(engine.claimPlayer(client.id, player.id, '9999'), /Code privé incorrect/);
  }
  await assert.rejects(engine.claimPlayer(client.id, player.id, '9999'), (error) => {
    assert.ok(error instanceof GameError);
    assert.equal(error.statusCode, 429);
    return true;
  });
  assert.equal(player.pinFailures, 5);
  assert.ok(player.pinLockedUntil);
  assert.ok(player.pinLastFailureAt);
  await assert.rejects(engine.claimPlayer(client.id, player.id, '1234'), /Trop de tentatives/);
  player.pinLockedUntil = new Date(Date.now() - 1000).toISOString();
  await engine.claimPlayer(client.id, player.id, '1234');
  assert.equal(client.playerId, player.id);
  assert.equal(player.pinFailures, 0);
  assert.equal(player.pinLockedUntil, null);
  assert.equal(player.pinLastFailureAt, null);
  state.phase = 'mayor';
  await assert.rejects(engine.resetPin(player.id, '5678'), /salon/);
});

test('les échecs du PIN décroissent avec le temps et le verrou est plafonné à 60 secondes', async () => {
  const state = createInitialState('TEST');
  const engine = new GameEngine(state);
  const player = await engine.addPlayer('Alice', null, '1234');
  const client = engine.addClient('Téléphone');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await assert.rejects(engine.claimPlayer(client.id, player.id, '9999'));
  }
  assert.equal(player.pinFailures, 5);
  assert.ok(player.pinLockedUntil);
  assert.ok(Date.parse(player.pinLockedUntil) - Date.now() <= 15_000);

  player.pinLockedUntil = new Date(Date.now() - 1000).toISOString();
  player.pinLastFailureAt = new Date(Date.now() - 120_000).toISOString();
  await assert.rejects(engine.claimPlayer(client.id, player.id, '9999'), /Code privé incorrect/);
  assert.equal(player.pinFailures, 2);
  assert.equal(player.pinLockedUntil, null);

  player.pinFailures = 12;
  player.pinLastFailureAt = new Date().toISOString();
  await assert.rejects(engine.claimPlayer(client.id, player.id, '9999'), (error) => {
    assert.ok(error instanceof GameError);
    assert.equal(error.statusCode, 429);
    return true;
  });
  assert.equal(player.pinFailures, 13);
  assert.ok(player.pinLockedUntil);
  const lockDuration = Date.parse(player.pinLockedUntil) - Date.now();
  assert.ok(lockDuration > 59_000 && lockDuration <= 60_000);

  player.pinLockedUntil = new Date(Date.now() - 1000).toISOString();
  await engine.claimPlayer(client.id, player.id, '1234');
  assert.equal(player.pinFailures, 0);
  assert.equal(player.pinLockedUntil, null);
  assert.equal(player.pinLastFailureAt, null);
});

test('une action nocturne inconnue est refusée sans bloquer la suivante', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0 });
  startGameAndElectMayor(state, engine);
  const wolf = playerByRole(state, 'loup');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);
  const revision = state.revision;
  assert.throws(() => engine.submitNightAction(wolf.id, { type: 'inconnue' } as unknown as NightAction), /Type d’action nocturne invalide/);
  assert.equal(state.revision, revision);
  assert.equal(state.night?.actions[wolf.id], undefined);
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(victim.alive, false);
});

test('le Voleur peut conserver son rôle quand une carte est écartée', async () => {
  const { state, engine } = await setup({ chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 1, voyante: 0 }, 6);
  startGameAndElectMayor(state, engine);
  const thief = playerByRole(state, 'voleur');
  assert.equal(state.night?.step, 'thief');
  assert.equal(state.night?.extraCardRoleIds.length, 1);
  engine.submitNightAction(thief.id, { type: 'thief', keep: true, extraIndex: null });
  assert.equal(thief.roleId, 'voleur');
  assert.notEqual(state.night?.step, 'thief');
});

test('le Voleur doit prendre un loup quand les deux cartes écartées en sont', async () => {
  const { state, engine } = await setup({
    chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 6,
    sorciere: 0, voleur: 1, voyante: 0, salvateur: 0,
  });
  startGameAndElectMayor(state, engine);
  const thief = playerByRole(state, 'voleur');
  assert.equal(state.night?.step, 'thief');
  assert.ok(state.night);
  state.night.extraCardRoleIds = ['loup', 'loup'];
  const revision = state.revision;

  assert.throws(
    () => engine.submitNightAction(thief.id, { type: 'thief', keep: true, extraIndex: null }),
    /vous devez échanger votre carte/,
  );
  assert.throws(() => engine.masterAdvance(), /doit choisir l’un des deux Loups-Garous/);
  assert.equal(state.revision, revision);
  assert.equal(state.players.find((player) => player.id === thief.id)?.roleId, 'voleur');

  engine.submitNightAction(thief.id, { type: 'thief', keep: false, extraIndex: 0 });
  assert.equal(state.players.find((player) => player.id === thief.id)?.roleId, 'loup');
  assert.equal(state.night?.extraCardRoleIds[0], 'voleur');
});

test('le Salvateur protège sa cible et ne peut pas la choisir deux nuits de suite', async () => {
  const { state, engine } = await setup({
    chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 4,
    sorciere: 0, voleur: 0, voyante: 0, salvateur: 1,
  });
  startGameAndElectMayor(state, engine);
  assert.equal(state.night?.step, 'salvateur');
  const salvateur = playerByRole(state, 'salvateur');
  const wolf = playerByRole(state, 'loup');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  const other = state.players.find((player) => player.roleId === 'villageois' && player.id !== victim?.id);
  assert.ok(victim && other);

  engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: victim.id });
  assert.equal(state.night?.step, 'loups');
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, true);
  assert.deepEqual(state.lastNightDeadIds, []);

  engine.masterAdvance();
  engine.masterAdvance();
  engine.masterAdvance();
  assert.equal(state.night?.step, 'salvateur');
  const client = state.clients.find((candidate) => candidate.playerId === salvateur.id);
  assert.ok(client);
  assert.equal(serializeForClient(state, client, engine).you.salvateurPreviousTargetId, victim.id);
  const revision = state.revision;
  assert.throws(
    () => engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: victim.id }),
    /deux nuits de suite/,
  );
  assert.equal(state.revision, revision);

  engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: other.id });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.players.find((player) => player.id === victim.id)?.alive, false);
  assert.equal(state.players.find((player) => player.id === other.id)?.alive, true);
});

test('le Salvateur bloque la morsure mais pas le poison', async () => {
  const { state, engine } = await setup({
    chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 3,
    sorciere: 1, voleur: 0, voyante: 0, salvateur: 1,
  });
  startGameAndElectMayor(state, engine);
  const salvateur = playerByRole(state, 'salvateur');
  const wolf = playerByRole(state, 'loup');
  const witch = playerByRole(state, 'sorciere');
  const victim = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(victim);

  engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: victim.id });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: victim.id });
  assert.equal(state.night?.step, 'sorciere');
  engine.submitNightAction(witch.id, { type: 'witch', healTargetId: null, poisonTargetId: victim.id });

  assert.equal(state.phase, 'day');
  assert.equal(victim.alive, false);
  assert.deepEqual(state.lastNightDeadIds, [victim.id]);
  assert.equal(witch.potions.poison, false);
  assert.match(witch.privateNotes.at(-1)?.text ?? '', /versé le poison sur/);
  assert.match(state.narrative.at(-1)?.text ?? '', new RegExp(victim.name));
  assert.doesNotMatch(state.narrative.at(-1)?.text ?? '', /personne n’est mort cette nuit/);
});

test('le chagrin des amoureux n’est pas bloqué par le Salvateur', async () => {
  const { state, engine } = await setup({
    chasseur: 0, cupidon: 1, loup: 1, petite_fille: 0, villageois: 3,
    sorciere: 0, voleur: 0, voyante: 0, salvateur: 1,
  });
  startGameAndElectMayor(state, engine);
  const cupid = playerByRole(state, 'cupidon');
  const salvateur = playerByRole(state, 'salvateur');
  const wolf = playerByRole(state, 'loup');
  const lovers = state.players.filter((player) => player.roleId === 'villageois');
  assert.ok(lovers.length >= 2);
  const first = lovers[0]!;
  const second = lovers[1]!;

  engine.submitNightAction(cupid.id, { type: 'cupid', loverIds: [first.id, second.id] });
  engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: second.id });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: first.id });

  assert.equal(first.alive, false);
  assert.equal(second.alive, false);
  assert.deepEqual(new Set(state.lastNightDeadIds), new Set([first.id, second.id]));
  assert.equal(state.settings.revealRoleOnDeath, true);
  assert.match(state.narrative.at(-1)?.text ?? '', /découverts sans vie/);
});

test('le Chasseur tire à l’aube, après la révélation, et sa balle ignore la protection', async () => {
  const changes: Array<{ revision: number; phase: GameState['phase'] }> = [];
  const { state, engine } = await setup({
    chasseur: 1, cupidon: 0, loup: 1, petite_fille: 0, villageois: 3,
    sorciere: 0, voleur: 0, voyante: 0, salvateur: 1,
  }, 6, (current) => changes.push({ revision: current.revision, phase: current.phase }));
  startGameAndElectMayor(state, engine);
  const hunter = playerByRole(state, 'chasseur');
  const salvateur = playerByRole(state, 'salvateur');
  const wolf = playerByRole(state, 'loup');
  const protectedTarget = state.players.find((player) => player.roleId === 'villageois');
  assert.ok(protectedTarget);

  engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: protectedTarget.id });
  const revision = state.revision;
  const changeCount = changes.length;
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: hunter.id });

  assert.equal(hunter.alive, false);
  assert.equal(state.phase, 'hunter');
  assert.equal(state.night, null);
  assert.equal(state.revision, revision + 1);
  assert.equal(changes.length, changeCount + 1);
  assert.deepEqual(changes.at(-1), { revision: revision + 1, phase: 'hunter' });
  assert.equal(changes.slice(changeCount).some((change) => change.phase === 'day'), false);
  assert.deepEqual(state.lastNightDeadIds, [hunter.id]);
  assert.equal(state.narrative.some((item) => /Le soleil se lève/.test(item.text)), true);
  assert.equal(state.narrative.some((item) => /Le Chasseur doit répliquer/.test(item.text)), true);
  assert.equal(state.narrative.at(-2)?.phase, 'day');
  assert.equal(state.narrative.at(-1)?.phase, 'hunter');
  assert.throws(() => engine.submitHunterTarget(hunter.id, null as unknown as string), /Choisissez un autre joueur vivant/);
  assert.throws(() => engine.masterAdvance(), /son tir ne peut pas être passé/);
  assert.deepEqual(state.pendingHunters, [hunter.id]);
  assert.equal(hunter.hasShot, false);

  engine.submitHunterTarget(hunter.id, protectedTarget.id);

  assert.equal(protectedTarget.alive, false);
  assert.equal(state.lastNightDeadIds.includes(protectedTarget.id), true);
  assert.equal(state.narrative.some((item) => item.text === `Un coup de feu déchire le silence. ${protectedTarget.name} est éliminé.`), true);
  const phaseAfterShot: string = state.phase;
  assert.ok(phaseAfterShot === 'day' || phaseAfterShot === 'game_over');
});

test('le tir du Chasseur annonce aussi le chagrin de l’amoureux de sa cible', async () => {
  const { state, engine } = await setup({
    chasseur: 1, cupidon: 1, loup: 1, petite_fille: 0, villageois: 2,
    sorciere: 0, voleur: 0, voyante: 0, salvateur: 1,
  });
  startGameAndElectMayor(state, engine);
  const cupid = playerByRole(state, 'cupidon');
  const hunter = playerByRole(state, 'chasseur');
  const salvateur = playerByRole(state, 'salvateur');
  const wolf = playerByRole(state, 'loup');
  const lovers = state.players.filter((player) => player.roleId === 'villageois');
  const target = lovers[0];
  const otherLover = lovers[1];
  assert.ok(target && otherLover);

  engine.submitNightAction(cupid.id, { type: 'cupid', loverIds: [target.id, otherLover.id] });
  engine.submitNightAction(salvateur.id, { type: 'salvateur', targetId: target.id });
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: hunter.id });
  assert.equal(state.phase, 'hunter');

  engine.submitHunterTarget(hunter.id, target.id);

  assert.equal(target.alive, false);
  assert.equal(otherLover.alive, false);
  assert.deepEqual(new Set(state.lastNightDeadIds), new Set([hunter.id, target.id, otherLover.id]));
  const text = state.narrative.at(-1)?.text ?? '';
  assert.match(text, new RegExp(target.name));
  assert.match(text, new RegExp(otherLover.name));
  assert.match(text, /série d’éliminations/);
});
