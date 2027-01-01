import type { GameEngine } from './engine.js';
import { ROLES } from './roles.js';
import type {
  Client,
  ClientState,
  GameState,
  NightAction,
  NightStep,
  Player,
  PlayerPrivateView,
  PrivateState,
  PublicPhase,
  PublicState,
} from './types.js';

export function serializePublic(state: GameState): PublicState {
  const deckSize = Object.values(state.roleCounts).reduce((sum, count) => sum + count, 0);
  const publicPhase: PublicPhase = state.phase === 'hunter' && !state.settings.revealRoleOnDeath ? 'waiting' : state.phase;
  return {
    revision: state.revision,
    roomCode: state.roomCode,
    phase: publicPhase,
    day: state.day,
    expectedPlayers: state.expectedPlayers,
    roleCounts: { ...state.roleCounts },
    deckSize,
    extraCardCount: state.phase === 'lobby'
      ? Math.max(0, deckSize - state.expectedPlayers)
      : Math.max(0, deckSize - state.players.length),
    players: state.players.map((player) => ({
      id: player.id,
      name: player.name,
      photo: player.photo ? `/api/players/${player.id}/photo` : null,
      alive: player.alive,
      connected: state.clients.some((client) => client.playerId === player.id && client.connected),
      claimed: state.clients.some((client) => client.playerId === player.id),
      revealedRole: (!player.alive && state.settings.revealRoleOnDeath) || state.phase === 'game_over'
        ? ROLES[player.roleId ?? 'villageois']
        : null,
      hasVoted: Boolean(state.votes[player.id]),
      isMayor: state.mayorId === player.id,
    })),
    clients: state.clients.map((client) => ({
      id: client.id,
      name: client.name,
      connected: client.connected,
      lastSeen: client.lastSeen,
      claimed: Boolean(client.playerId),
      playerName: state.players.find((player) => player.id === client.playerId)?.name ?? null,
      isMaster: state.masterClientId === client.id,
    })),
    masterClientId: state.masterClientId,
    mayorId: state.mayorId,
    pendingMayorSuccessorId: state.pendingMayorSuccessorId,
    mayorRound: state.mayorRound,
    mayorCandidateIds: [...state.mayorCandidateIds],
    mayorResults: state.mayorResults.map((result) => ({ ...result, votes: {}, voteCounts: { ...result.voteCounts }, candidateIds: [...result.candidateIds] })),
    night: state.night && publicPhase !== 'mayor' && publicPhase !== 'waiting' ? { number: state.night.number, step: state.night.step } : null,
    votes: {},
    ballotCount: Object.keys(state.votes).length,
    villageTieCandidateIds: [...state.villageTieCandidateIds],
    lastVoteResult: state.lastVoteResult ? {
      ...state.lastVoteResult,
      votes: {},
      voteCounts: { ...state.lastVoteResult.voteCounts },
      deadIds: [...state.lastVoteResult.deadIds],
    } : null,
    lastNightDeadIds: [...state.lastNightDeadIds],
    pendingHunters: state.settings.revealRoleOnDeath ? [...state.pendingHunters] : [],
    winner: state.winner,
    settings: { ...state.settings },
    narrative: state.narrative.map((item) => {
      const hidden = !state.settings.revealRoleOnDeath && item.phase === 'hunter';
      return {
        id: item.id,
        day: item.day,
        phase: hidden ? 'waiting' : item.phase,
        text: hidden ? 'Une action doit encore être résolue avant que le village ne continue.' : item.text,
        createdAt: item.createdAt,
      };
    }),
    serverTime: new Date().toISOString(),
  };
}

function emptyPrivateView(): PlayerPrivateView {
  return {
    playerId: null,
    playerName: null,
    role: null,
    originalRole: null,
    loverIds: [],
    wolfAllyIds: [],
    potions: null,
    notes: [],
    extraCards: [],
    wolfVotes: [],
    spyEnabled: false,
    spyObservations: [],
    witchVictimIds: [],
    salvateurPreviousTargetId: null,
    voteTargetId: null,
    hunterPending: false,
    mayorSuccessionPending: false,
    actionSubmitted: false,
    actionSkipped: false,
  };
}

function expectedActionType(step: NightStep, player: Player): NightAction['type'] | null {
  switch (step) {
    case 'thief': return 'thief';
    case 'cupid': return 'cupid';
    case 'salvateur': return 'salvateur';
    case 'loups':
      if (player.roleId === 'loup') return 'wolf';
      if (player.roleId === 'petite_fille') return 'spy';
      return null;
    case 'voyante': return 'seer';
    case 'sorciere': return 'witch';
  }
}

function serializePlayerPrivate(state: GameState, player: Player | null, engine: GameEngine): PlayerPrivateView {
  if (!player) return emptyPrivateView();
  const night = state.phase === 'mayor' ? null : state.night;
  const ownAction = night ? night.actions[player.id] : null;
  const isSpying = ownAction?.type === 'spy' && ownAction.enabled;
  const canSeePack = player.roleId === 'loup' || isSpying;
  return {
    playerId: player.id,
    playerName: player.name,
    role: player.roleId ? ROLES[player.roleId] : null,
    originalRole: player.originalRoleId ? ROLES[player.originalRoleId] : null,
    loverIds: [...player.lovers],
    wolfAllyIds: player.roleId === 'loup' && state.phase !== 'mayor'
      ? state.players.filter((candidate) => candidate.roleId === 'loup').map((candidate) => candidate.id)
      : [],
    potions: player.roleId === 'sorciere' ? { ...player.potions } : null,
    notes: player.privateNotes.map((note) => ({ ...note })),
    extraCards: engine.getExtraCards(player.id),
    wolfVotes: canSeePack && night?.step === 'loups' ? engine.getWolfVotes() : [],
    spyEnabled: isSpying,
    spyObservations: player.spyObservations.map((observation) => ({ ...observation })),
    witchVictimIds: player.roleId === 'sorciere' && night?.step === 'sorciere' ? engine.getWitchVictimIds() : [],
    salvateurPreviousTargetId: player.roleId === 'salvateur' && night && player.salvateurLastNight === night.number - 1
      ? player.salvateurLastTargetId
      : null,
    voteTargetId: state.votes[player.id] ?? null,
    hunterPending: state.pendingHunters.includes(player.id),
    mayorSuccessionPending: state.pendingMayorSuccessorId === player.id,
    actionSubmitted: Boolean(night && expectedActionType(night.step, player) && night.actions[player.id]?.type === expectedActionType(night.step, player)),
    actionSkipped: Boolean(night?.skippedIds.includes(player.id)),
  };
}

export function serializeForClient(state: GameState, client: Client, engine: GameEngine): ClientState {
  const player = state.players.find((candidate) => candidate.id === client.playerId) ?? null;
  const isMaster = state.masterClientId === client.id;
  const view = serializePlayerPrivate(state, player, engine);
  const you: PrivateState = {
    ...view,
    clientId: client.id,
    clientName: client.name,
    isMaster,
    masterActionPending: isMaster && state.phase === 'succession',
    sharedPlayers: isMaster && state.settings.sharedScreenMode
      ? state.players.map((candidate) => serializePlayerPrivate(state, candidate, engine))
      : [],
    wolfTieTargets: isMaster ? engine.getWolfTieTargets() : [],
    audioQueue: isMaster
      ? state.narrative
          .filter((item) => !item.playedBy.includes(client.id) && item.audioStatus !== 'stale')
          .slice(-12)
          .map((item) => {
            const hidden = !state.settings.revealRoleOnDeath && item.phase === 'hunter';
            return {
              id: item.id,
              text: hidden ? 'Une action doit encore être résolue avant que le village ne continue.' : item.text,
              status: hidden ? 'disabled' : item.audioStatus,
              audioUrl: !hidden && item.audioStatus === 'ready' ? `/api/narration/${item.id}/audio` : null,
            };
          })
      : [],
  };
  return { public: serializePublic(state), you };
}
