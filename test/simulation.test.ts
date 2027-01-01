import assert from 'node:assert/strict';
import test from 'node:test';
import { GameEngine, createInitialState } from '../src/engine.js';
import { CURRENT_RULES_VERSION, type GameState, type Player, type RoleId, type Winner } from '../src/types.js';

interface Preset {
  name: string;
  players: number;
  counts: Record<RoleId, number>;
}

interface WolfPlan {
  primary: string;
  secondary: string;
  divided: boolean;
}

interface SimulationContext {
  seed: number;
  preset: string;
  state: GameState;
  engine: GameEngine;
  rng: () => number;
  action: string;
  actions: number;
  fallbacks: string[];
  wolfTies: number;
  globalVotes: number;
  tieCloses: number;
  loverPairs: number;
  hunterShots: number;
  successions: number;
  secondVotes: number;
  forcedThieves: number;
  secondVoteDay: number;
  wolfPlans: Map<number, WolfPlan>;
  globalVoteDay: number;
  trace: string[];
}

interface GameResult {
  seed: number;
  preset: string;
  winner: Winner;
  days: number;
  actions: number;
  fallbacks: string[];
  wolfTies: number;
  globalVotes: number;
  tieCloses: number;
  loverPairs: number;
  hunterShots: number;
  successions: number;
  secondVotes: number;
  forcedThieves: number;
}

const presets: Preset[] = [
  { name: '6 rôles', players: 6, counts: { chasseur: 1, cupidon: 1, loup: 1, petite_fille: 1, villageois: 2, sorciere: 1, voleur: 1, voyante: 0, salvateur: 0 } },
  { name: '8 rôles', players: 8, counts: { chasseur: 1, cupidon: 1, loup: 2, petite_fille: 1, villageois: 2, sorciere: 1, voleur: 1, voyante: 1, salvateur: 0 } },
  { name: '10 rôles', players: 10, counts: { chasseur: 1, cupidon: 1, loup: 3, petite_fille: 1, villageois: 3, sorciere: 1, voleur: 1, voyante: 1, salvateur: 0 } },
  { name: '12 avec Salvateur', players: 12, counts: { chasseur: 1, cupidon: 1, loup: 3, petite_fille: 1, villageois: 4, sorciere: 1, voleur: 1, voyante: 1, salvateur: 1 } },
  { name: '13 défaut', players: 13, counts: { chasseur: 1, cupidon: 1, loup: 2, petite_fille: 1, villageois: 6, sorciere: 1, voleur: 1, voyante: 1, salvateur: 1 } },
];

const duelPreset: Preset = {
  name: 'Duel',
  players: 6,
  counts: { chasseur: 0, cupidon: 0, loup: 2, petite_fille: 0, villageois: 4, sorciere: 0, voleur: 0, voyante: 0, salvateur: 0 },
};

function randomFor(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, values: T[]): T {
  if (values.length === 0) throw new Error('Choix aléatoire dans une liste vide.');
  return values[Math.floor(rng() * values.length)]!;
}

function living(state: GameState): Player[] {
  return state.players.filter((player) => player.alive);
}

function isolate(state: GameState, players: Player[]): void {
  for (const player of state.players) {
    player.alive = players.includes(player);
    player.lovers = [];
  }
}

function link(first: Player, second: Player): void {
  first.lovers = [second.id];
  second.lovers = [first.id];
}

function checkInvariants(state: GameState, context: SimulationContext): void {
  const fail = (message: string): never => {
    throw new Error(`${message} | seed=${context.seed} action=${context.action} phase=${state.phase} step=${state.night?.step ?? '-'} day=${state.day}`);
  };
  const ids = new Set(state.players.map((player) => player.id));
  if (ids.size !== state.players.length) fail('Identifiants de joueurs dupliqués.');
  for (const player of state.players) {
    for (const loverId of player.lovers) {
      const lover = state.players.find((candidate) => candidate.id === loverId)!;
      if (!lover) fail(`Amoureux inconnu ${loverId}.`);
      if (lover.alive !== player.alive) fail(`Chagrin asymétrique entre ${player.id} et ${loverId}.`);
    }
    if (typeof player.potions.heal !== 'boolean' || typeof player.potions.poison !== 'boolean') fail(`Potions invalides pour ${player.id}.`);
  }
  if (new Set(state.pendingHunters).size !== state.pendingHunters.length) fail('Chasseurs en attente dupliqués.');
  for (const id of state.pendingHunters) {
    const player = state.players.find((candidate) => candidate.id === id);
    if (!player || player.alive || player.roleId !== 'chasseur' || player.hasShot) fail(`Chasseur en attente invalide ${id}.`);
  }
  if (state.pendingMayorSuccessorId) {
    const mayor = state.players.find((player) => player.id === state.pendingMayorSuccessorId);
    if (!mayor || mayor.alive) fail('Succession de maire invalide.');
  }
  if (state.phase === 'night' && !state.night) fail('Nuit sans état nocturne.');
  if (!['night', 'mayor'].includes(state.phase) && state.night) fail('État nocturne hors nuit/mayor.');
  if ((state.phase === 'game_over') !== (state.winner !== null)) fail(`Phase/winner incohérents: ${state.phase}/${state.winner}.`);
  for (const id of state.lastNightDeadIds) {
    if (state.players.find((player) => player.id === id)?.alive) fail(`Mort nocturne encore vivante ${id}.`);
  }
  if (state.lastVoteResult) {
    const result = state.lastVoteResult;
    for (const [targetId, count] of Object.entries(result.voteCounts)) {
      if (!Number.isInteger(count) || count < 0) fail(`Compteur de vote invalide ${targetId}=${count}.`);
    }
    if (result.eliminatedId && state.players.find((player) => player.id === result.eliminatedId)?.alive) fail('Éliminé du vote encore vivant.');
    for (const id of result.deadIds) {
      if (state.players.find((player) => player.id === id)?.alive) fail(`Mort de vote encore vivante ${id}.`);
    }
  }
  if (state.winner) {
    const survivors = living(state);
    const wolfCount = survivors.filter((player) => player.roleId === 'loup').length;
    if (state.winner === 'egalite' && survivors.length !== 0) fail('Égalité avec des survivants.');
    if (state.winner === 'village' && wolfCount !== 0) fail('Victoire du village avec un loup vivant.');
    if (state.winner === 'loups' && wolfCount !== survivors.length) fail('Victoire des loups avec un Villageois vivant.');
    if (state.winner === 'amoureux') {
      if (survivors.length !== 2) fail('Victoire amoureux sans duo.');
      const first = survivors[0]!;
      const second = survivors[1]!;
      if (!first.lovers.includes(second.id)) fail('Victoire amoureux sans lien.');
      if ((first.roleId === 'loup') === (second.roleId === 'loup')) fail('Victoire amoureux sur une paire non mixte.');
    }
  }
}

async function createGame(seed: number, preset: Preset): Promise<SimulationContext> {
  const state = createInitialState('SIM');
  const engine = new GameEngine(state, { onChange: () => {}, onNarrative: () => {} }, randomFor(seed));
  engine.setExpectedPlayers(preset.players);
  engine.setSettings({ sharedScreenMode: true, revealRoleOnDeath: seed % 2 === 0 });
  for (const [roleId, count] of Object.entries(preset.counts)) engine.setRoleCount(roleId as RoleId, count);
  for (let index = 0; index < preset.players; index += 1) await engine.addPlayer(`J${index + 1}`, null, '1234');
  const context: SimulationContext = {
    seed,
    preset: preset.name,
    state,
    engine,
    rng: randomFor((seed ^ 0x9e3779b9) >>> 0),
    action: 'startGame',
    actions: 0,
    fallbacks: [],
    wolfTies: 0,
    globalVotes: 0,
    tieCloses: 0,
    loverPairs: 0,
    hunterShots: 0,
    successions: 0,
    secondVotes: 0,
    forcedThieves: 0,
    secondVoteDay: 0,
    wolfPlans: new Map(),
    globalVoteDay: 0,
    trace: [],
  };
  state.rulesVersion = 0;
  engine.startGame();
  assert.equal(state.rulesVersion, CURRENT_RULES_VERSION);
  checkInvariants(state, context);
  return context;
}

async function createVoteContext(seed: number): Promise<SimulationContext> {
  const context = await createGame(seed, duelPreset);
  const { state } = context;
  state.mayorId = null;
  state.night = null;
  state.phase = 'vote';
  state.day = 2;
  state.votes = {};
  state.villageTieCandidateIds = [];
  state.lastVoteResult = null;
  state.pendingHunters = [];
  state.pendingMayorSuccessorId = null;
  state.winner = null;
  return context;
}

function pendingPlayers(context: SimulationContext, roleId: RoleId, type: string): Player[] {
  const night = context.state.night;
  if (!night) throw new Error('Action nocturne sans état nocturne.');
  return living(context.state).filter((player) => player.roleId === roleId
    && !night.skippedIds.includes(player.id)
    && night.actions[player.id]?.type !== type);
}

function act(context: SimulationContext): void {
  const { state, engine, rng } = context;
  context.action = `${state.phase}/${state.night?.step ?? '-'}#${context.actions + 1}`;
  if (state.phase === 'mayor') {
    const voters = living(state);
    const voter = voters.find((player) => !state.votes[player.id]);
    if (!voter) {
      engine.masterAdvance();
      context.fallbacks.push(context.action);
      return;
    }
    const targets = voters.filter((player) => player.id !== voter.id
      && (state.mayorRound === 1 || state.mayorCandidateIds.includes(player.id)));
    engine.submitMayorVote(voter.id, pick(rng, targets).id);
    return;
  }
  if (state.phase === 'night') {
    const night = state.night;
    if (!night) throw new Error('Nuit sans état.');
    if (night.step === 'thief') {
      const playerId = night.currentThiefId;
      if (!playerId) {
        engine.masterAdvance();
        context.fallbacks.push(context.action);
        return;
      }
      const forced = night.extraCardRoleIds.length === 2 && night.extraCardRoleIds.every((roleId) => roleId === 'loup');
      if (forced) context.forcedThieves += 1;
      const keep = forced ? false : rng() < 0.5;
      engine.submitNightAction(playerId, { type: 'thief', keep, extraIndex: keep ? null : Math.floor(rng() * night.extraCardRoleIds.length) });
      return;
    }
    if (night.step === 'cupid') {
      const player = pendingPlayers(context, 'cupidon', 'cupid')[0];
      if (player) {
        const targets = living(state);
        const first = pick(rng, targets);
        const second = pick(rng, targets.filter((candidate) => candidate.id !== first.id));
        context.loverPairs += 1;
        engine.submitNightAction(player.id, { type: 'cupid', loverIds: [first.id, second.id] });
        return;
      }
    }
    if (night.step === 'salvateur') {
      const player = pendingPlayers(context, 'salvateur', 'salvateur')[0];
      if (player) {
        const targets = living(state).filter((candidate) => !(player.salvateurLastNight === night.number - 1 && player.salvateurLastTargetId === candidate.id));
        engine.submitNightAction(player.id, { type: 'salvateur', targetId: pick(rng, targets).id });
        return;
      }
    }
    if (night.step === 'loups') {
      const girl = pendingPlayers(context, 'petite_fille', 'spy')[0];
      if (girl) {
        engine.submitNightAction(girl.id, { type: 'spy', enabled: rng() < 0.75 });
        return;
      }
      const wolves = living(state).filter((player) => player.roleId === 'loup');
      const player = pendingPlayers(context, 'loup', 'wolf')[0];
      if (player) {
        if (!context.wolfPlans.has(night.number)) {
          const targets = living(state).filter((candidate) => candidate.roleId !== 'loup');
          const primary = pick(rng, targets);
          const secondary = pick(rng, targets);
          context.wolfPlans.set(night.number, {
            primary: primary.id,
            secondary: secondary.id,
            divided: wolves.length > 1 && primary.id !== secondary.id && rng() < 0.2,
          });
        }
        const plan = context.wolfPlans.get(night.number)!;
        const index = wolves.findIndex((candidate) => candidate.id === player.id);
        const targetId = plan.divided && index % 2 === 1 ? plan.secondary : plan.primary;
        engine.submitNightAction(player.id, { type: 'wolf', targetId });
        return;
      }
      const tieTargets = engine.getWolfTieTargets();
      if (tieTargets.length > 0) {
        engine.resolveWolfTie(pick(rng, tieTargets).targetId);
        context.wolfTies += 1;
        return;
      }
    }
    if (night.step === 'voyante') {
      const player = pendingPlayers(context, 'voyante', 'seer')[0];
      if (player) {
        const targets = living(state).filter((candidate) => candidate.id !== player.id);
        engine.submitNightAction(player.id, { type: 'seer', targetId: pick(rng, targets).id });
        return;
      }
    }
    if (night.step === 'sorciere') {
      const player = pendingPlayers(context, 'sorciere', 'witch')[0];
      if (player) {
        const healTargetId = player.potions.heal && night.wolfTargetId && rng() < 0.5 ? night.wolfTargetId : null;
        const poisonTargets = living(state).filter((candidate) => candidate.id !== player.id && candidate.id !== healTargetId);
        const poisonTargetId = player.potions.poison && poisonTargets.length > 0 && rng() < 0.45 ? pick(rng, poisonTargets).id : null;
        engine.submitNightAction(player.id, { type: 'witch', healTargetId, poisonTargetId });
        return;
      }
    }
    engine.masterAdvance();
    context.fallbacks.push(context.action);
    return;
  }
  if (state.phase === 'day') {
    engine.masterAdvance();
    return;
  }
  if (state.phase === 'vote') {
    const survivors = living(state);
    if (state.villageTieCandidateIds.length > 0 && context.secondVoteDay !== state.day) {
      context.secondVoteDay = state.day;
      context.secondVotes += 1;
    }
    if (context.globalVoteDay !== state.day && state.villageTieCandidateIds.length === 0 && rng() < 0.04) {
      context.globalVoteDay = state.day;
      const target = rng() < 0.85 ? pick(rng, survivors) : null;
      engine.masterGlobalVote(target?.id ?? null);
      context.globalVotes += 1;
      return;
    }
    const voter = survivors.find((player) => !state.votes[player.id]);
    if (voter) {
      const candidateIds = state.villageTieCandidateIds.length > 0 ? state.villageTieCandidateIds : survivors.map((player) => player.id);
      const targets = survivors.filter((player) => player.id !== voter.id && candidateIds.includes(player.id));
      if (targets.length > 0) {
        engine.submitVote(voter.id, pick(rng, targets).id);
        return;
      }
    }
    if (state.villageTieCandidateIds.length > 0) {
      engine.masterSkipVillageTie();
      context.tieCloses += 1;
      return;
    }
    engine.masterAdvance();
    context.fallbacks.push(context.action);
    return;
  }
  if (state.phase === 'hunter') {
    const playerId = state.pendingHunters[0];
    if (!playerId) throw new Error(`Tir bloqué sans Chasseur | seed=${context.seed}`);
    const targets = living(state).filter((player) => player.id !== playerId);
    if (targets.length === 0) throw new Error(`Tir bloqué sans cible | seed=${context.seed}`);
    context.hunterShots += 1;
    engine.submitHunterTarget(playerId, pick(rng, targets).id);
    return;
  }
  if (state.phase === 'succession') {
    const playerId = state.pendingMayorSuccessorId;
    if (!playerId) throw new Error(`Succession sans maire | seed=${context.seed}`);
    const targets = living(state).filter((player) => player.id !== playerId);
    if (targets.length === 0) {
      engine.masterAdvance();
      context.fallbacks.push(context.action);
      return;
    }
    context.successions += 1;
    engine.submitMayorSuccessor(playerId, pick(rng, targets).id);
    return;
  }
  if (state.phase === 'reveal') {
    engine.masterAdvance();
    return;
  }
  throw new Error(`Phase inattendue ${state.phase} | seed=${context.seed}`);
}

async function playGame(seed: number, preset: Preset): Promise<GameResult> {
  const context = await createGame(seed, preset);
  try {
    while (context.state.phase !== 'game_over' && context.actions < 2000) {
      context.trace.push(`${context.actions}:${context.state.phase}/${context.state.night?.step ?? '-'}:vivants=${living(context.state).length}`);
      if (context.trace.length > 30) context.trace.shift();
      act(context);
      context.actions += 1;
      checkInvariants(context.state, context);
    }
    if (context.state.phase !== 'game_over') throw new Error(`Limite d’actions atteinte (${context.actions}).`);
    const winner = context.state.winner;
    assert.ok(winner);
    return {
      seed,
      preset: preset.name,
      winner,
      days: context.state.day,
      actions: context.actions,
      fallbacks: context.fallbacks,
      wolfTies: context.wolfTies,
      globalVotes: context.globalVotes,
      tieCloses: context.tieCloses,
      loverPairs: context.loverPairs,
      hunterShots: context.hunterShots,
      successions: context.successions,
      secondVotes: context.secondVotes,
      forcedThieves: context.forcedThieves,
    };
  } catch (error) {
    const details = error instanceof Error ? error.stack : String(error);
    throw new Error(`seed=${seed} preset=${preset.name} phase=${context.state.phase} action=${context.action}\n${context.trace.join('\n')}\n${details}`);
  }
}

function sum(results: GameResult[], key: 'wolfTies' | 'globalVotes' | 'tieCloses' | 'loverPairs' | 'hunterShots' | 'successions' | 'secondVotes' | 'forcedThieves'): number {
  return results.reduce((total, result) => total + result[key], 0);
}

const gameCount = Number(process.env.SIMULATION_GAMES ?? 100);
const firstSeed = Number(process.env.SIMULATION_START_SEED ?? 1);
const defaultCampaign = gameCount === 100 && firstSeed === 1;

test('campagne de parties simulées reproductibles', async () => {
  assert.ok(Number.isInteger(gameCount) && gameCount > 0);
  assert.ok(Number.isInteger(firstSeed) && firstSeed > 0);
  const results: GameResult[] = [];
  for (let seed = firstSeed; seed < firstSeed + gameCount; seed += 1) {
    results.push(await playGame(seed, presets[(seed - 1) % presets.length]!));
  }
  assert.deepEqual(results.flatMap((result) => result.fallbacks), []);
  if (defaultCampaign) {
    assert.ok(sum(results, 'wolfTies') > 0, 'Aucun départage de loups couvert.');
    assert.ok(sum(results, 'globalVotes') > 0, 'Aucun vote global couvert.');
    assert.ok(sum(results, 'loverPairs') > 0, 'Aucune paire d’amoureux couverte.');
    assert.ok(sum(results, 'hunterShots') > 0, 'Aucun tir de Chasseur couvert.');
    assert.ok(sum(results, 'successions') > 0, 'Aucune succession couverte.');
    assert.ok(sum(results, 'secondVotes') > 0, 'Aucun second vote couvert.');
    assert.ok(sum(results, 'forcedThieves') > 0, 'Aucun échange forcé du Voleur couvert.');
    assert.ok(results.some((result) => result.winner === 'amoureux'), 'Aucune victoire d’amoureux couverte.');
  }
  if (process.env.SIMULATION_REPORT === '1') {
    const winners = Object.fromEntries(['village', 'loups', 'amoureux', 'egalite'].map((winner) => [winner, results.filter((result) => result.winner === winner).length]));
    console.log(JSON.stringify({ games: results.length, winners, wolfTies: sum(results, 'wolfTies'), globalVotes: sum(results, 'globalVotes'), loverPairs: sum(results, 'loverPairs'), hunterShots: sum(results, 'hunterShots'), successions: sum(results, 'successions'), secondVotes: sum(results, 'secondVotes'), forcedThieves: sum(results, 'forcedThieves'), maxDays: Math.max(...results.map((result) => result.days)), maxActions: Math.max(...results.map((result) => result.actions)) }));
  }
});

test('un 1 contre 1 sans lien amoureux continue après deux égalités', async () => {
  const context = await createVoteContext(101);
  const { state, engine } = context;
  const wolf = state.players.find((player) => player.roleId === 'loup')!;
  const villager = state.players.find((player) => player.roleId === 'villageois')!;
  isolate(state, [wolf, villager]);
  state.phase = 'day';
  engine.masterAdvance();
  engine.submitVote(wolf.id, villager.id);
  engine.submitVote(villager.id, wolf.id);
  assert.equal(state.phase, 'vote');
  assert.equal(state.villageTieCandidateIds.length, 2);
  assert.equal(state.winner, null);
  engine.submitVote(wolf.id, villager.id);
  engine.submitVote(villager.id, wolf.id);
  assert.equal(state.phase, 'reveal');
  assert.equal(state.lastVoteResult?.eliminatedId, null);
  assert.equal(state.winner, null);
  engine.masterAdvance();
  engine.submitNightAction(wolf.id, { type: 'wolf', targetId: villager.id });
  assert.equal(state.phase, 'game_over');
  assert.equal(state.winner, 'loups');
  checkInvariants(state, context);
});

test('un duo mixte gagne après un vote simulé', async () => {
  const context = await createVoteContext(102);
  const { state, engine } = context;
  const wolf = state.players.find((player) => player.roleId === 'loup')!;
  const villagers = state.players.filter((player) => player.roleId === 'villageois');
  const lover = villagers[0]!;
  const other = villagers[1]!;
  isolate(state, [wolf, lover, other]);
  link(wolf, lover);
  engine.submitVote(wolf.id, other.id);
  engine.submitVote(lover.id, other.id);
  engine.submitVote(other.id, wolf.id);
  assert.equal(other.alive, false);
  assert.equal(wolf.alive, true);
  assert.equal(lover.alive, true);
  assert.equal(state.phase, 'game_over');
  assert.equal(state.winner, 'amoureux');
  checkInvariants(state, context);
});
