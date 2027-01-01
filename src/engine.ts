import { randomInt } from 'node:crypto';
import { DEFAULT_ROLE_COUNTS, ROLES, deckFromCounts, fitRoleCountsToPlayerCount, isWolf, maxCountForRole } from './roles.js';
import { buildPlayer, createId, createRoomCode, createToken, hashPin, verifyPin } from './security.js';
import type {
  Client,
  GameState,
  NightAction,
  NightState,
  NightStep,
  NarrativeItem,
  NarratorContext,
  Player,
  RoleId,
  Winner,
} from './types.js';
import { CURRENT_RULES_VERSION, ROLE_IDS } from './types.js';

export class GameError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
    this.name = 'GameError';
  }
}

interface EngineHooks {
  onChange: () => void;
  onNarrative: (item: NarrativeItem, context: NarratorContext) => void;
}

interface PendingNarrative {
  text: string;
  context: NarratorContext;
  phase: NarrativeItem['phase'] | null;
}

interface DeathEntry {
  id: string;
  cause: 'wolf' | 'poison' | 'hunter' | 'vote' | 'grief';
}

const NIGHT_STEPS: NightStep[] = ['thief', 'cupid', 'salvateur', 'voyante', 'loups', 'sorciere'];
const NIGHT_ACTION_TYPES: NightAction['type'][] = ['thief', 'cupid', 'salvateur', 'wolf', 'spy', 'seer', 'witch'];
const PIN_FAILURE_DECAY_MS = 30_000;
const PIN_LOCK_MAX_MS = 60_000;

function thiefMustBecomeWolf(night: NightState): boolean {
  return night.extraCardRoleIds.length === 2 && night.extraCardRoleIds.every((roleId) => isWolf(roleId));
}

function decayPinFailures(player: Player, now: number, expiredLock: number | null): void {
  if (player.pinFailures <= 0) {
    player.pinFailures = 0;
    player.pinLastFailureAt = null;
    return;
  }
  const reference = player.pinLastFailureAt ?? (expiredLock === null ? null : new Date(expiredLock).toISOString());
  const lastFailure = reference ? Date.parse(reference) : Number.NaN;
  if (!Number.isFinite(lastFailure)) {
    player.pinFailures = 0;
    player.pinLastFailureAt = null;
    return;
  }
  const elapsed = Math.max(0, now - lastFailure);
  const decay = Math.floor(elapsed / PIN_FAILURE_DECAY_MS);
  if (decay === 0) {
    player.pinLastFailureAt = reference ?? null;
    return;
  }
  player.pinFailures = Math.max(0, player.pinFailures - decay);
  player.pinLastFailureAt = player.pinFailures === 0
    ? null
    : new Date(now - (elapsed % PIN_FAILURE_DECAY_MS)).toISOString();
}

const STEP_TEXT: Record<NightStep, string> = {
  thief: 'Le Voleur découvre les cartes laissées sur la table.',
  cupid: 'Cupidon ajuste son arc dans le silence.',
  salvateur: 'Le Salvateur choisit discrètement une personne à protéger.',
  loups: 'La meute ouvre les yeux. Que les villageois gardent le silence.',
  voyante: 'La Voyante tend la main vers le voile du destin.',
  sorciere: 'La Sorcière sort ses deux fioles de son coffret.',
};

export function createInitialState(roomCode = createRoomCode()): GameState {
  const now = new Date().toISOString();
  return {
    version: 1,
    rulesVersion: CURRENT_RULES_VERSION,
    revision: 0,
    roomCode,
    phase: 'lobby',
    day: 0,
    expectedPlayers: 13,
    roleCounts: { ...DEFAULT_ROLE_COUNTS },
    players: [],
    clients: [],
    masterClientId: null,
    mayorId: null,
    pendingMayorSuccessorId: null,
    successionReturn: 'night',
    mayorRound: 1,
    mayorCandidateIds: [],
    mayorResults: [],
    night: null,
    votes: {},
    villageTieCandidateIds: [],
    lastVoteResult: null,
    lastNightDeadIds: [],
    pendingHunters: [],
    hunterReturn: 'night',
    winner: null,
    settings: { revealRoleOnDeath: true, sharedScreenMode: false },
    narrative: [],
    createdAt: now,
    updatedAt: now,
  };
}

export class GameEngine {
  private pendingNarratives: PendingNarrative[] = [];

  constructor(
    public readonly state: GameState,
    private readonly hooks: EngineHooks = { onChange: () => undefined, onNarrative: () => undefined },
    private readonly random: () => number = () => randomInt(0, 2 ** 32) / 2 ** 32,
  ) {}

  addClient(name: string): Client {
    const now = new Date().toISOString();
    const client: Client = {
      id: createId(),
      token: createToken(),
      name,
      playerId: null,
      connected: true,
      createdAt: now,
      lastSeen: now,
    };
    this.state.clients.push(client);
    this.commit();
    return client;
  }

  removeClient(clientId: string): void {
    const client = this.requireClient(clientId);
    if (this.state.masterClientId === clientId && this.state.phase !== 'lobby') {
      throw new GameError('Transférez le rôle de maître avant de supprimer cet écran.', 409);
    }
    if (this.state.masterClientId === clientId) this.state.masterClientId = null;
    this.state.clients = this.state.clients.filter((candidate) => candidate.id !== clientId);
    this.commit();
  }

  setClientConnected(clientId: string, connected: boolean): void {
    const client = this.requireClient(clientId);
    client.connected = connected;
    client.lastSeen = new Date().toISOString();
    this.commit();
  }

  setClientName(clientId: string, name: string): void {
    this.requireClient(clientId).name = name;
    this.commit();
  }

  setMaster(clientId: string | null): void {
    if (clientId === null && this.state.phase !== 'lobby') {
      throw new GameError('Un écran maître doit rester désigné pendant la partie.', 409);
    }
    if (clientId !== null) {
      const client = this.requireClient(clientId);
      if (this.state.phase !== 'lobby' && !client.connected) {
        throw new GameError('Le nouvel écran maître doit être connecté.', 409);
      }
    }
    this.state.masterClientId = clientId;
    this.commit();
  }

  async addPlayer(name: string, photo: string | null, pin: string): Promise<Player> {
    this.requireLobby();
    if (this.state.players.length >= 18) throw new GameError('Le village est limité à 18 joueurs.');
    if (this.state.players.some((player) => player.name.toLowerCase() === name.toLowerCase())) {
      throw new GameError('Un joueur porte déjà ce nom.', 409);
    }
    const player = await buildPlayer(name, photo, pin);
    this.state.players.push(player);
    this.commit();
    return player;
  }

  setPlayerPhoto(playerId: string, photoFile: string | null): void {
    this.requireLobby();
    this.requirePlayer(playerId).photo = photoFile;
    this.commit();
  }

  removePlayer(playerId: string): void {
    this.requireLobby();
    this.state.players = this.state.players.filter((player) => player.id !== playerId);
    for (const client of this.state.clients) {
      if (client.playerId === playerId) client.playerId = null;
    }
    this.commit();
  }

  async claimPlayer(clientId: string, playerId: string, pin: string): Promise<void> {
    const client = this.requireClient(clientId);
    const player = this.requirePlayer(playerId);
    if (client.playerId && client.playerId !== playerId) {
      throw new GameError('Cet écran est déjà associé à un autre profil.', 409);
    }
    const previousScreens = this.state.clients.filter((other) => other.id !== clientId && other.playerId === playerId);
    if (previousScreens.some((other) => other.connected)) {
      throw new GameError('Ce profil est déjà associé à un autre écran connecté.', 409);
    }
    const now = Date.now();
    let expiredLock: number | null = null;
    if (player.pinLockedUntil) {
      const lockedUntil = Date.parse(player.pinLockedUntil);
      if (Number.isFinite(lockedUntil) && lockedUntil > now) {
        throw new GameError(`Trop de tentatives. Réessayez dans ${Math.ceil((lockedUntil - now) / 1000)} s.`, 429);
      }
      expiredLock = Number.isFinite(lockedUntil) ? lockedUntil : null;
      player.pinLockedUntil = null;
    }
    if (!await verifyPin(pin, player.pinSalt, player.pinHash)) {
      const failedAt = Date.now();
      decayPinFailures(player, failedAt, expiredLock);
      player.pinFailures += 1;
      player.pinLastFailureAt = new Date(failedAt).toISOString();
      if (player.pinFailures >= 5) {
        const duration = Math.min(PIN_LOCK_MAX_MS, 15_000 * 2 ** (player.pinFailures - 5));
        player.pinLockedUntil = new Date(failedAt + duration).toISOString();
        this.commit();
        throw new GameError(`Trop de tentatives. Réessayez dans ${Math.ceil(duration / 1000)} s.`, 429);
      }
      this.commit();
      throw new GameError('Code privé incorrect.', 403);
    }
    player.pinFailures = 0;
    player.pinLockedUntil = null;
    player.pinLastFailureAt = null;
    for (const previous of previousScreens) previous.playerId = null;
    client.playerId = playerId;
    this.commit();
  }

  unclaimPlayer(clientId: string): void {
    const client = this.requireClient(clientId);
    if (this.state.phase !== 'lobby') throw new GameError('On ne change de profil que dans le salon.', 409);
    client.playerId = null;
    this.commit();
  }

  async resetPin(playerId: string, pin: string): Promise<void> {
    this.requireLobby();
    const player = this.requirePlayer(playerId);
    const { salt, hash } = await hashPin(pin);
    player.pinSalt = salt;
    player.pinHash = hash;
    player.pinFailures = 0;
    player.pinLockedUntil = null;
    player.pinLastFailureAt = null;
    this.commit();
  }

  markNarrationPlayed(itemId: string, clientId: string): void {
    const item = this.state.narrative.find((candidate) => candidate.id === itemId);
    if (!item) throw new GameError('Narration introuvable.', 404);
    if (!item.playedBy.includes(clientId)) item.playedBy.push(clientId);
    this.commit();
  }

  setExpectedPlayers(count: number): void {
    this.requireLobby();
    if (!Number.isInteger(count) || count < 6 || count > 18) {
      throw new GameError('Le nombre de joueurs doit être compris entre 6 et 18.');
    }
    this.state.expectedPlayers = count;
    this.commit();
  }

  setRoleCount(roleId: RoleId, count: number): void {
    this.requireLobby();
    if (!ROLE_IDS.includes(roleId) || !Number.isInteger(count) || count < 0 || count > maxCountForRole(roleId)) {
      throw new GameError('Nombre de cartes invalide : une seule carte par rôle spécial, jusqu’à 18 Loups-Garous et Villageois.');
    }
    this.state.roleCounts[roleId] = count;
    this.commit();
  }

  setSettings(settings: Partial<GameState['settings']>): void {
    this.requireLobby();
    this.state.settings = { ...this.state.settings, ...settings };
    this.commit();
  }

  startGame(): void {
    this.requireLobby();
    const players = this.state.players;
    for (const roleId of ROLE_IDS) {
      if (this.state.roleCounts[roleId] > maxCountForRole(roleId)) {
        throw new GameError(`${ROLES[roleId].name} est limité à ${maxCountForRole(roleId)} carte(s).`);
      }
    }
    const deck = deckFromCounts(this.state.roleCounts);
    if (players.length !== this.state.expectedPlayers) {
      throw new GameError(`Il faut exactement ${this.state.expectedPlayers} profils pour commencer.`);
    }
    if (players.length < 6) throw new GameError('Il faut au moins 6 joueurs.');
    if (deck.length < players.length || deck.length - players.length > 2) {
      throw new GameError('Le paquet doit contenir le nombre de joueurs, plus zéro, une ou deux cartes écartées.');
    }
    if (!deck.includes('loup')) throw new GameError('Ajoutez au moins un Loup-Garou.');
    if (deck.every((role) => role === 'loup')) throw new GameError('Ajoutez au moins un joueur du village.');
    if (!this.state.settings.sharedScreenMode && players.some((player) => !this.state.clients.some((client) => client.playerId === player.id && client.connected))) {
      throw new GameError('Associez chaque joueur à un écran connecté, ou activez le mode passe-téléphone.', 409);
    }

    const shuffled = this.shuffle(deck);
    players.forEach((player, index) => {
      const roleId = shuffled[index];
      if (!roleId) throw new GameError('Distribution impossible.');
      player.roleId = roleId;
      player.originalRoleId = roleId;
      player.alive = true;
      player.lovers = [];
      player.potions = { heal: true, poison: true };
      player.hasShot = false;
      player.salvateurLastTargetId = null;
      player.salvateurLastNight = 0;
      player.spyObservations = [];
      player.privateNotes = [];
    });

    this.state.phase = 'mayor';
    this.state.rulesVersion = CURRENT_RULES_VERSION;
    this.state.day = 1;
    this.state.winner = null;
    this.state.votes = {};
    this.state.villageTieCandidateIds = [];
    this.state.lastVoteResult = null;
    this.state.lastNightDeadIds = [];
    this.state.pendingHunters = [];
    this.state.mayorId = null;
    this.state.pendingMayorSuccessorId = null;
    this.state.successionReturn = 'night';
    this.state.mayorRound = 1;
    this.state.mayorCandidateIds = [];
    this.state.mayorResults = [];
    this.state.narrative = [];
    this.state.night = this.emptyNight(1, shuffled.slice(players.length));
    this.queueNarrative('Avant le premier sommeil, le village de Thiercelieux élit son maire.', {
      kind: 'mayor',
      facts: { day: 1, candidates: players.map((player) => player.name) },
    });
    this.commit();
  }

  restart(): void {
    this.state.phase = 'lobby';
    this.state.rulesVersion = CURRENT_RULES_VERSION;
    this.state.day = 0;
    this.state.expectedPlayers = Math.min(18, Math.max(6, this.state.players.length || 13));
    this.state.roleCounts = fitRoleCountsToPlayerCount(this.state.roleCounts, this.state.expectedPlayers);
    this.state.night = null;
    this.state.votes = {};
    this.state.villageTieCandidateIds = [];
    this.state.lastVoteResult = null;
    this.state.lastNightDeadIds = [];
    this.state.pendingHunters = [];
    this.state.mayorId = null;
    this.state.pendingMayorSuccessorId = null;
    this.state.successionReturn = 'night';
    this.state.mayorRound = 1;
    this.state.mayorCandidateIds = [];
    this.state.mayorResults = [];
    this.state.winner = null;
    this.state.narrative = [];
    for (const player of this.state.players) {
      player.roleId = null;
      player.originalRoleId = null;
      player.alive = true;
      player.lovers = [];
      player.potions = { heal: true, poison: true };
      player.hasShot = false;
      player.salvateurLastTargetId = null;
      player.salvateurLastNight = 0;
      player.spyObservations = [];
      player.privateNotes = [];
    }
    this.commit();
  }

  submitNightAction(playerId: string, action: NightAction): void {
    if (!action || typeof action !== 'object' || !NIGHT_ACTION_TYPES.includes(action.type)) {
      throw new GameError('Type d’action nocturne invalide.');
    }
    const night = this.requireNight();
    const player = this.requirePlayer(playerId);
    if (this.state.phase !== 'night') throw new GameError('Ce n’est pas le moment pour cette action.', 409);
    if (!player.alive) throw new GameError('Un joueur éliminé ne peut plus agir.', 409);
    if (night.skippedIds.includes(playerId)) throw new GameError('Cette action a été passée.', 409);
    const existing = night.actions[playerId];
    const mayUseNewRole = existing?.type === 'thief' && night.step !== 'thief' && action.type !== 'thief';
    const mayRepeatSpy = existing?.type === 'spy' && action.type === 'spy';
    if (existing && !mayUseNewRole && !mayRepeatSpy) throw new GameError('Action déjà soumise pour cette étape.', 409);

    const snapshot = structuredClone(this.state);
    const narrativeSnapshot = [...this.pendingNarratives];
    try {
      switch (action.type) {
        case 'thief': {
          if (night.step !== 'thief' || night.currentThiefId !== playerId) throw new GameError('Ce n’est pas à ce Voleur de jouer.', 409);
          if (typeof action.keep !== 'boolean') throw new GameError('Choix du Voleur invalide.');
          if (!action.keep && (action.extraIndex === null || !Number.isInteger(action.extraIndex) || !night.extraCardRoleIds[action.extraIndex])) {
            throw new GameError('Choisissez une carte écartée valide.');
          }
          if (thiefMustBecomeWolf(night) && action.keep) {
            throw new GameError('Les deux cartes écartées sont des Loups-Garous : vous devez échanger votre carte.', 409);
          }
          break;
        }
        case 'cupid': {
          if (night.step !== 'cupid' || night.number !== 1 || player.roleId !== 'cupidon') {
            throw new GameError('Cupidon ne peut pas agir maintenant.', 409);
          }
          if (!Array.isArray(action.loverIds) || action.loverIds.length !== 2) throw new GameError('Choisissez deux amoureux.');
          const [firstId, secondId] = action.loverIds;
          if (firstId === secondId) throw new GameError('Choisissez deux joueurs différents.');
          const first = this.requirePlayer(firstId);
          const second = this.requirePlayer(secondId);
          if (!first.alive || !second.alive) throw new GameError('Les amoureux doivent être vivants.');
          break;
        }
        case 'salvateur': {
          if (night.step !== 'salvateur' || player.roleId !== 'salvateur') {
            throw new GameError('Le Salvateur ne peut pas agir maintenant.', 409);
          }
          if (typeof action.targetId !== 'string') throw new GameError('Cible de protection invalide.');
          const target = this.requirePlayer(action.targetId);
          if (!target.alive) throw new GameError('Choisissez un joueur vivant.');
          if (player.salvateurLastNight === night.number - 1 && player.salvateurLastTargetId === target.id) {
            throw new GameError('Le Salvateur ne peut pas protéger la même personne deux nuits de suite.', 409);
          }
          break;
        }
        case 'wolf': {
          if (night.step !== 'loups' || player.roleId !== 'loup') throw new GameError('Seuls les loups peuvent voter ici.', 409);
          if (typeof action.targetId !== 'string') throw new GameError('Cible de loup invalide.');
          const target = this.requirePlayer(action.targetId);
          if (!target.alive || target.id === player.id || isWolf(target.roleId)) {
            throw new GameError('Les loups doivent choisir un villageois vivant.', 409);
          }
          break;
        }
        case 'spy': {
          if (night.step !== 'loups' || player.roleId !== 'petite_fille') {
            throw new GameError('La Petite Fille ne peut pas espionner maintenant.', 409);
          }
          if (typeof action.enabled !== 'boolean') throw new GameError('Choix d’espionnage invalide.');
          break;
        }
        case 'seer': {
          if (night.step !== 'voyante' || player.roleId !== 'voyante') throw new GameError('La Voyante ne peut pas agir maintenant.', 409);
          if (typeof action.targetId !== 'string') throw new GameError('Cible de vision invalide.');
          const target = this.requirePlayer(action.targetId);
          if (!target.alive || target.id === player.id) throw new GameError('Choisissez un autre joueur vivant.');
          break;
        }
        case 'witch': {
          if (night.step !== 'sorciere' || player.roleId !== 'sorciere') throw new GameError('La Sorcière ne peut pas agir maintenant.', 409);
          if (action.healTargetId !== null && typeof action.healTargetId !== 'string') throw new GameError('Cible de guérison invalide.');
          if (action.poisonTargetId !== null && typeof action.poisonTargetId !== 'string') throw new GameError('Cible de poison invalide.');
          if (action.healTargetId !== null) {
            if (!player.potions.heal || action.healTargetId !== night.wolfTargetId) {
              throw new GameError('Cette potion de guérison ne peut pas être utilisée sur cette cible.');
            }
          }
          if (action.poisonTargetId !== null) {
            const target = this.requirePlayer(action.poisonTargetId);
            if (!player.potions.poison || !target.alive || target.id === player.id) {
              throw new GameError('Cette potion de poison ne peut pas être utilisée sur cette cible.');
            }
          }
          if (action.healTargetId !== null && action.healTargetId === action.poisonTargetId) {
            throw new GameError('Une Sorcière ne peut pas guérir et empoisonner la même personne.');
          }
          break;
        }
        default:
          throw new GameError('Action nocturne inconnue.');
      }

      night.actions[playerId] = action;
      if (action.type === 'thief') {
        if (!action.keep && action.extraIndex !== null) {
          const previousRole = player.roleId;
          const newRole = night.extraCardRoleIds[action.extraIndex];
          if (!previousRole || !newRole) throw new GameError('Échange impossible.');
          player.roleId = newRole;
          night.extraCardRoleIds[action.extraIndex] = previousRole;
          this.addPrivateNote(player, `Vous avez échangé votre carte. Votre nouveau rôle est ${ROLES[newRole].name}.`);
        } else {
          this.addPrivateNote(player, 'Vous avez gardé votre rôle de Voleur.');
        }
      } else if (action.type === 'salvateur') {
        player.salvateurLastTargetId = action.targetId;
        player.salvateurLastNight = night.number;
        this.addPrivateNote(player, `Vous protégez ${this.requirePlayer(action.targetId).name} cette nuit.`);
      } else if (action.type === 'seer') {
        const target = this.requirePlayer(action.targetId);
        this.addPrivateNote(player, `Votre vision : ${target.name} est ${ROLES[target.roleId ?? 'villageois'].name}.`);
      }
      this.recordSpyObservations();
      this.advanceNightIfReady();
    } catch (error) {
      Object.assign(this.state, snapshot);
      this.pendingNarratives = narrativeSnapshot;
      throw error;
    }
    this.commit();
  }

  resolveWolfTie(targetId: string): void {
    const night = this.requireNight();
    if (this.state.phase !== 'night' || night.step !== 'loups') throw new GameError('Aucune égalité de loups à trancher.', 409);
    const votes = this.wolfVotes();
    const targets = new Set(votes.map((vote) => vote.targetId));
    const wolvesDone = this.livingByRole('loup').every((player) => this.isDone(player.id, 'wolf'));
    if (targets.size <= 1 || !wolvesDone) {
      throw new GameError('Le départage exige une vraie égalité et toutes les actions de l’étape terminées.', 409);
    }
    if (!votes.some((vote) => vote.targetId === targetId)) {
      throw new GameError('La cible doit avoir reçu au moins un vote de loup.');
    }
    night.wolfTargetId = targetId;
    this.completeWolfStep();
    this.commit();
  }

  submitHunterTarget(playerId: string, targetId: string): void {
    if (this.state.phase !== 'hunter' || !this.state.pendingHunters.includes(playerId)) {
      throw new GameError(this.state.settings.revealRoleOnDeath
        ? 'Ce Chasseur ne peut pas tirer maintenant.'
        : 'Aucune action ne vous attend maintenant.', 409);
    }
    if (typeof targetId !== 'string') throw new GameError('Choisissez un autre joueur vivant.');
    const hunter = this.requirePlayer(playerId);
    const target = this.requirePlayer(targetId);
    if (!target.alive || target.id === playerId) throw new GameError('Choisissez un autre joueur vivant.', 409);
    hunter.hasShot = true;
    this.state.pendingHunters = this.state.pendingHunters.filter((id) => id !== playerId);
    const killed = this.resolveDeaths([{ id: target.id, cause: 'hunter' }]);
    if (this.state.hunterReturn === 'night') {
      this.state.lastNightDeadIds.push(...killed.filter((id) => !this.state.lastNightDeadIds.includes(id)));
    }
    if (this.state.hunterReturn === 'vote' && this.state.lastVoteResult) {
      this.state.lastVoteResult.deadIds.push(...killed.filter((id) => !this.state.lastVoteResult?.deadIds.includes(id)));
    }
    if (killed.length > 0) {
      const additionalDeaths = killed
        .filter((id) => id !== target.id)
        .map((id) => this.requirePlayer(id).name);
      let text = this.state.settings.revealRoleOnDeath
        ? `Un coup de feu déchire le silence. ${target.name} est éliminé.`
        : `${target.name} est éliminé.`;
      if (additionalDeaths.length > 0) text += ` La série d’éliminations emporte aussi ${this.formatNames(additionalDeaths)}.`;
      this.queueNarrative(text, {
        kind: 'dawn',
        facts: {
          eliminated: target.name,
          dead: killed.map((id) => this.requirePlayer(id).name),
          day: this.state.day,
        },
      });
    }
    this.continueAfterHunters();
    this.commit();
  }

  submitMayorVote(playerId: string, targetId: string): void {
    if (this.state.phase !== 'mayor') throw new GameError('L’élection du maire n’est pas ouverte.', 409);
    const voter = this.requirePlayer(playerId);
    const target = this.requirePlayer(targetId);
    if (!voter.alive || !target.alive || voter.id === target.id) throw new GameError('Vote de maire invalide.', 409);
    if (this.state.mayorRound > 1 && !this.state.mayorCandidateIds.includes(targetId)) {
      throw new GameError('Ce joueur n’est pas candidat au second tour.', 409);
    }
    this.state.votes[playerId] = targetId;
    const living = this.livingPlayers();
    if (living.every((player) => this.state.votes[player.id])) this.resolveMayorVote(false);
    this.commit();
  }

  submitMayorSuccessor(playerId: string, targetId: string): void {
    if (this.state.phase !== 'succession' || this.state.pendingMayorSuccessorId !== playerId) {
      throw new GameError('Ce maire ne peut pas désigner de successeur maintenant.', 409);
    }
    if (typeof targetId !== 'string') throw new GameError('Choisissez un joueur vivant.');
    const successor = this.requirePlayer(targetId);
    if (!successor.alive || successor.id === playerId) throw new GameError('Choisissez un autre joueur vivant.', 409);
    this.finishMayorSuccession(successor.id);
    this.commit();
  }

  submitVote(playerId: string, targetId: string): void {
    if (this.state.phase !== 'vote') throw new GameError('Le vote n’est pas ouvert.', 409);
    const voter = this.requirePlayer(playerId);
    const target = this.requirePlayer(targetId);
    if (!voter.alive || !target.alive || voter.id === target.id) throw new GameError('Vote invalide.', 409);
    if (this.state.villageTieCandidateIds.length > 0 && !this.state.villageTieCandidateIds.includes(targetId)) {
      throw new GameError('Choisissez un joueur ex æquo au second vote.', 409);
    }
    this.state.votes[playerId] = targetId;
    const living = this.livingPlayers();
    if (living.every((player) => this.state.votes[player.id])) this.resolveVote(false);
    this.commit();
  }

  masterAdvance(): void {
    switch (this.state.phase) {
      case 'mayor':
        this.resolveMayorVote(true);
        break;
      case 'night': {
        const night = this.requireNight();
        if (night.step === 'loups') {
          const uniqueTargets = new Set(this.wolfVotes().map((vote) => vote.targetId));
          const actorsDone = this.livingByRole('loup').every((wolf) => this.isDone(wolf.id, 'wolf'));
          if (uniqueTargets.size > 1 && actorsDone) {
            throw new GameError('Les loups sont divisés : choisissez la cible dans les boutons de départage.', 409);
          }
        }
        this.skipCurrentNightStep();
        break;
      }
      case 'day':
        this.openVote();
        return;
      case 'vote':
        if (this.state.villageTieCandidateIds.length > 0) throw new GameError('Le second vote est en cours : laissez les joueurs voter ou clore sans élimination.', 409);
        this.resolveVote(true);
        break;
      case 'succession':
        this.finishMayorSuccession(null);
        break;
      case 'reveal':
        this.nextNight();
        return;
      case 'hunter':
        throw new GameError('Le Chasseur doit choisir un joueur vivant : son tir ne peut pas être passé.', 409);
      default:
        throw new GameError('Aucune action à avancer dans cette phase.', 409);
    }
    this.commit();
  }

  masterSkipVillageTie(): void {
    if (this.state.phase !== 'vote' || this.state.villageTieCandidateIds.length === 0) {
      throw new GameError('Aucune égalité de village à clore.', 409);
    }
    const votes = { ...this.state.votes };
    this.state.villageTieCandidateIds = [];
    this.state.lastVoteResult = {
      day: this.state.day,
      votes,
      voteCounts: Object.fromEntries(this.countVotes(votes)),
      eliminatedId: null,
      deadIds: [],
      tie: true,
      tieBrokenByMayor: false,
      global: false,
    };
    this.state.votes = votes;
    this.queueNarrative('Le maître clôt le second vote à égalité sans élimination.', {
      kind: 'vote',
      facts: { day: this.state.day, override: true },
    });
    this.continueAfterVote();
    this.commit();
  }

  masterGlobalVote(targetId: string | null): void {
    if (this.state.phase !== 'vote') throw new GameError('Le vote n’est pas ouvert.', 409);
    if (this.state.villageTieCandidateIds.length > 0) {
      throw new GameError('Le second vote doit d’abord être terminé.', 409);
    }
    const target = targetId === null ? null : this.requirePlayer(targetId);
    if (target && !target.alive) throw new GameError('Choisissez un joueur vivant.', 409);
    this.resolveVote(true, targetId, true);
    this.commit();
  }

  getWolfVotes(): Array<{ voterId: string; voterName: string; targetId: string; targetName: string }> {
    return this.wolfVotes();
  }

  getWolfTieTargets(): Array<{ targetId: string; targetName: string }> {
    const night = this.state.night;
    if (this.state.phase !== 'night' || !night || night.step !== 'loups') return [];
    const votes = this.wolfVotes();
    const targetIds = [...new Set(votes.map((vote) => vote.targetId))];
    const actorsDone = this.livingByRole('loup').every((wolf) => this.isDone(wolf.id, 'wolf'));
    if (targetIds.length <= 1 || !actorsDone) return [];
    return targetIds.flatMap((targetId) => {
      const target = this.state.players.find((player) => player.id === targetId);
      return target ? [{ targetId, targetName: target.name }] : [];
    });
  }

  getWitchVictimIds(): string[] {
    const night = this.state.night;
    return night?.wolfTargetId ? [night.wolfTargetId] : [];
  }

  getExtraCards(playerId: string) {
    const night = this.state.night;
    if (!night || night.step !== 'thief' || night.currentThiefId !== playerId) return [];
    return night.extraCardRoleIds.map((id) => ROLES[id]);
  }

  private openVote(): void {
    if (this.state.phase !== 'day') throw new GameError('Le vote ne peut pas encore ouvrir.', 409);
    this.state.phase = 'vote';
    this.state.votes = {};
    this.queueNarrative('Les discussions s’apaisent. Le village passe au vote.', {
      kind: 'vote',
      facts: { day: this.state.day, living: this.livingPlayers().map((player) => player.name) },
    });
    this.commit();
  }

  private nextNight(): void {
    if (this.state.phase !== 'reveal') throw new GameError('La nuit ne peut pas encore commencer.', 409);
    this.state.day += 1;
    this.state.phase = 'night';
    this.state.votes = {};
    this.state.villageTieCandidateIds = [];
    this.state.lastVoteResult = null;
    this.state.lastNightDeadIds = [];
    this.state.night = this.emptyNight(this.state.day, []);
    this.queueNarrative(`Le jour ${this.state.day - 1} s’achève. Une nouvelle nuit enveloppe Thiercelieux.`, {
      kind: 'night',
      facts: { night: this.state.day },
    });
    this.prepareFirstStep();
    this.commit();
  }

  private resolveMayorVote(force: boolean): void {
    if (this.state.phase !== 'mayor') return;
    const living = this.livingPlayers();
    if (!force && !living.every((player) => this.state.votes[player.id])) return;
    const round = this.state.mayorRound;
    const votes = Object.fromEntries(
      Object.entries(this.state.votes).filter(([voterId, targetId]) => {
        const voter = this.state.players.find((player) => player.id === voterId);
        const target = this.state.players.find((player) => player.id === targetId);
        return voter?.alive && target?.alive && (round === 1 || this.state.mayorCandidateIds.includes(targetId));
      }),
    );
    const counts = new Map<string, number>();
    for (const targetId of Object.values(votes)) counts.set(targetId, (counts.get(targetId) ?? 0) + 1);
    const max = Math.max(0, ...counts.values());
    const leaders = [...counts.entries()].filter(([, count]) => count === max && max > 0).map(([id]) => id);
    const mayorId = leaders.length === 1 ? leaders[0] ?? null : null;
    this.state.mayorResults.push({
      round,
      votes,
      voteCounts: Object.fromEntries(counts),
      candidateIds: round === 1 ? living.map((player) => player.id) : [...this.state.mayorCandidateIds],
      mayorId,
      tie: leaders.length !== 1,
    });
    this.state.votes = votes;

    if (mayorId) {
      this.state.mayorId = mayorId;
      const mayor = this.requirePlayer(mayorId);
      this.queueNarrative(`${mayor.name} est élu maire de Thiercelieux.`, {
        kind: 'mayor',
        facts: { day: this.state.day, mayor: mayor.name, round },
      });
      this.beginFirstNight();
      return;
    }
    if (round === 1 && leaders.length > 1) {
      this.state.mayorRound = 2;
      this.state.mayorCandidateIds = leaders;
      this.state.votes = {};
      this.queueNarrative(`Égalité entre ${this.formatNames(leaders.map((id) => this.requirePlayer(id).name))}. Un second tour départage les candidats.`, {
        kind: 'mayor',
        facts: { day: this.state.day, round: 2, candidates: leaders.map((id) => this.requirePlayer(id).name) },
      });
      return;
    }
    this.state.mayorId = null;
    this.queueNarrative('Aucune majorité ne se dégage. La première nuit commence sans maire.', {
      kind: 'mayor',
      facts: { day: this.state.day, round },
    });
    this.beginFirstNight();
  }

  private beginFirstNight(): void {
    if (this.state.phase !== 'mayor') return;
    this.state.phase = 'night';
    this.state.votes = {};
    this.queueNarrative('Le village de Thiercelieux ferme ses volets. La première nuit commence.', {
      kind: 'night',
      facts: { night: 1, mayorId: this.state.mayorId },
    });
    this.prepareFirstStep();
  }

  private countVotes(votes: Record<string, string>): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [voterId, targetId] of Object.entries(votes)) {
      const weight = voterId === this.state.mayorId && this.requirePlayer(voterId).alive ? 2 : 1;
      counts.set(targetId, (counts.get(targetId) ?? 0) + weight);
    }
    return counts;
  }

  private resolveVote(force: boolean, tieBreakId: string | null = null, global = false): void {
    if (this.state.phase !== 'vote') return;
    const tieRevote = !global && this.state.villageTieCandidateIds.length > 0;
    const living = this.livingPlayers();
    if (!global && !force && !living.every((player) => this.state.votes[player.id])) return;
    const candidateIds = tieRevote ? [...this.state.villageTieCandidateIds] : [];
    const votes = Object.fromEntries(
      Object.entries(this.state.votes).filter(([voterId, targetId]) => {
        const voter = this.state.players.find((player) => player.id === voterId);
        const target = this.state.players.find((player) => player.id === targetId);
        return voter?.alive && target?.alive && (!tieRevote || candidateIds.includes(targetId));
      }),
    );
    const counts = this.countVotes(votes);
    const max = Math.max(0, ...counts.values());
    const leaders = [...counts.entries()].filter(([, count]) => count === max && max > 0).map(([id]) => id);
    let eliminatedId: string | null = null;
    let tieBrokenByMayor = false;
    if (global) {
      eliminatedId = tieBreakId;
    } else if (leaders.length === 1) {
      eliminatedId = leaders[0] ?? null;
    } else if (leaders.length > 1 && !tieRevote) {
      const mayor = this.state.mayorId ? this.requirePlayer(this.state.mayorId) : null;
      const mayorTargetId = mayor?.alive ? votes[mayor.id] : undefined;
      if (mayorTargetId && leaders.includes(mayorTargetId)) {
        eliminatedId = mayorTargetId;
        tieBrokenByMayor = true;
      } else if (!force) {
        this.state.villageTieCandidateIds = leaders;
        this.state.votes = {};
        this.queueNarrative(`Égalité entre ${this.formatNames(leaders.map((id) => this.requirePlayer(id).name))}. Un second vote départage uniquement ces joueurs.`, {
          kind: 'vote',
          facts: { day: this.state.day, candidates: leaders.map((id) => this.requirePlayer(id).name) },
        });
        return;
      }
    }
    this.state.villageTieCandidateIds = [];
    const killed = eliminatedId ? this.resolveDeaths([{ id: eliminatedId, cause: 'vote' }]) : [];
    const recordedVotes: Record<string, string> = global ? {} : votes;
    this.state.lastVoteResult = {
      day: this.state.day,
      votes: recordedVotes,
      voteCounts: global ? {} : Object.fromEntries(counts),
      eliminatedId,
      deadIds: killed,
      tie: global ? false : leaders.length !== 1,
      tieBrokenByMayor,
      global,
    };
    this.state.votes = recordedVotes;

    this.clearHuntersWithoutTargets();
    if (this.state.pendingHunters.length > 0) {
      this.state.phase = 'hunter';
      this.state.hunterReturn = 'vote';
      this.queueNarrative(this.state.settings.revealRoleOnDeath
        ? 'Avant de quitter le village, une dernière vengeance doit être accomplie.'
        : 'Une action doit encore être résolue avant que le village ne continue.', {
        kind: 'vote',
        facts: { day: this.state.day },
      });
    } else {
      this.continueAfterVote();
    }
  }

  private concludeVote(): void {
    const result = this.state.lastVoteResult;
    const eliminated = result?.eliminatedId ? this.state.players.find((player) => player.id === result.eliminatedId) : null;
    const additionalDeaths = (result?.deadIds ?? [])
      .filter((id) => id !== result?.eliminatedId)
      .map((id) => this.requirePlayer(id).name);
    let text: string;
    if (result?.global) {
      text = eliminated
        ? `Le vote global désigne ${eliminated.name}.`
        : 'Le vote global ne désigne personne. Personne ne quitte le village aujourd’hui.';
    } else {
      text = eliminated
        ? `${eliminated.name} a été désigné par le village.`
        : 'Le vote ne dégage aucune majorité. Personne ne quitte le village aujourd’hui.';
    }
    if (eliminated && this.state.settings.revealRoleOnDeath) {
      text += ` Son rôle est révélé : ${ROLES[eliminated.roleId ?? 'villageois'].name}.`;
    }
    if (result?.tieBrokenByMayor) text += ' Le vote du maire a départagé les ex æquo.';
    if (additionalDeaths.length > 0) text += ` La série d’éliminations emporte aussi ${this.formatNames(additionalDeaths)}.`;
    const winner = this.determineWinner();
    if (!winner) this.state.phase = 'reveal';
    this.queueNarrative(text, {
      kind: 'vote',
      facts: {
        day: this.state.day,
        eliminated: eliminated?.name ?? null,
        dead: (result?.deadIds ?? []).map((id) => this.requirePlayer(id).name),
        tie: result?.tie ?? true,
        tieBrokenByMayor: result?.tieBrokenByMayor ?? false,
        global: result?.global ?? false,
      },
    });
    if (winner) this.applyWinnerIfAny();
  }

  private continueAfterVote(): void {
    this.concludeVote();
    if (this.state.phase === 'game_over' || !this.state.pendingMayorSuccessorId) return;
    this.queueMayorSuccession('vote');
  }

  private skipCurrentNightStep(): void {
    const night = this.requireNight();
    const skipMissing = (playerId: string, type: NightAction['type']) => {
      if (!this.hasAction(playerId, type) && !night.skippedIds.includes(playerId)) night.skippedIds.push(playerId);
    };
    switch (night.step) {
      case 'thief':
        if (thiefMustBecomeWolf(night)) {
          throw new GameError('Le Voleur doit choisir l’un des deux Loups-Garous écartés.', 409);
        }
        if (night.currentThiefId) skipMissing(night.currentThiefId, 'thief');
        break;
      case 'cupid':
        for (const player of this.livingByRole('cupidon')) skipMissing(player.id, 'cupid');
        break;
      case 'salvateur':
        for (const player of this.livingByRole('salvateur')) skipMissing(player.id, 'salvateur');
        break;
      case 'loups':
        for (const player of this.livingByRole('loup')) skipMissing(player.id, 'wolf');
        break;
      case 'voyante':
        for (const player of this.livingByRole('voyante')) skipMissing(player.id, 'seer');
        break;
      case 'sorciere':
        for (const player of this.livingByRole('sorciere')) skipMissing(player.id, 'witch');
        break;
    }
    this.advanceNightIfReady();
  }

  private advanceNightIfReady(): void {
    const night = this.requireNight();
    let guard = 0;
    while (this.state.phase === 'night' && guard++ < 12) {
      switch (night.step) {
        case 'thief':
          if (night.currentThiefId && !this.isDone(night.currentThiefId, 'thief')) return;
          this.advanceThiefQueue();
          if (night.step === 'thief') return;
          break;
        case 'cupid': {
          const cupids = this.livingByRole('cupidon');
          if (!cupids.every((player) => this.isDone(player.id, 'cupid'))) return;
          for (const cupid of cupids) {
            const action = night.actions[cupid.id];
            if (action?.type !== 'cupid') continue;
            const [firstId, secondId] = action.loverIds;
            this.linkLovers(firstId, secondId);
            this.addPrivateNote(cupid, `Vous avez uni ${this.requirePlayer(firstId).name} et ${this.requirePlayer(secondId).name}.`);
          }
          this.moveToNextStep('cupid');
          break;
        }
        case 'salvateur': {
          const salvateurs = this.livingByRole('salvateur');
          if (!salvateurs.every((player) => this.isDone(player.id, 'salvateur'))) return;
          this.moveToNextStep('salvateur');
          break;
        }
        case 'loups': {
          const wolves = this.livingByRole('loup');
          if (!wolves.every((player) => this.isDone(player.id, 'wolf'))) return;
          const votes = this.wolfVotes();
          const targets = new Set(votes.map((vote) => vote.targetId));
          if (votes.length > 0 && targets.size !== 1) return;
          night.wolfTargetId = votes[0]?.targetId ?? null;
          this.completeWolfStep();
          break;
        }
        case 'voyante': {
          const seers = this.livingByRole('voyante');
          if (!seers.every((player) => this.isDone(player.id, 'seer'))) return;
          this.moveToNextStep('voyante');
          break;
        }
        case 'sorciere': {
          const witches = this.livingByRole('sorciere');
          if (!witches.every((player) => this.isDone(player.id, 'witch'))) return;
          this.applyWitchActions();
          this.resolveNightDeaths();
          return;
        }
      }
      if (this.state.phase !== 'night') return;
      if (this.state.night !== night) return;
      if (this.state.phase === 'night' && this.isStepWaiting(night.step)) return;
    }
  }

  private isStepWaiting(step: NightStep): boolean {
    const night = this.requireNight();
    switch (step) {
      case 'thief':
        return Boolean(night.currentThiefId && !this.isDone(night.currentThiefId, 'thief'));
      case 'cupid':
        return this.livingByRole('cupidon').some((player) => !this.isDone(player.id, 'cupid'));
      case 'salvateur':
        return this.livingByRole('salvateur').some((player) => !this.isDone(player.id, 'salvateur'));
      case 'loups': {
        const wolves = this.livingByRole('loup');
        if (wolves.some((player) => !this.isDone(player.id, 'wolf'))) return true;
        return this.wolfVotes().length > 0 && new Set(this.wolfVotes().map((vote) => vote.targetId)).size > 1;
      }
      case 'voyante':
        return this.livingByRole('voyante').some((player) => !this.isDone(player.id, 'seer'));
      case 'sorciere':
        return this.livingByRole('sorciere').some((player) => !this.isDone(player.id, 'witch'));
    }
  }

  private prepareFirstStep(): void {
    const night = this.requireNight();
    if (night.number === 1 && night.extraCardRoleIds.length > 0) {
      night.thiefQueue = this.state.players.filter((player) => player.roleId === 'voleur' && player.alive).map((player) => player.id);
    }
    this.advanceThiefQueue();
  }

  private advanceThiefQueue(): void {
    const night = this.requireNight();
    const next = night.thiefQueue.find((id) => !this.isDone(id, 'thief') && this.requirePlayer(id).alive);
    if (next && night.number === 1 && night.extraCardRoleIds.length > 0) {
      night.currentThiefId = next;
      night.step = 'thief';
      this.queueNarrative(STEP_TEXT.thief, { kind: 'night', facts: { night: night.number, step: 'thief' } });
      return;
    }
    night.currentThiefId = null;
    this.moveToNextStep('thief');
  }

  private moveToNextStep(from: NightStep): void {
    const night = this.requireNight();
    const start = NIGHT_STEPS.indexOf(from) + 1;
    for (const step of NIGHT_STEPS.slice(start)) {
      if (step === 'thief') continue;
      if (step === 'cupid' && night.number !== 1) continue;
      const roleByStep: Partial<Record<NightStep, RoleId>> = {
        cupid: 'cupidon',
        salvateur: 'salvateur',
        loups: 'loup',
        voyante: 'voyante',
        sorciere: 'sorciere',
      };
      const roleId = roleByStep[step];
      const hasActors = roleId ? this.livingByRole(roleId).length > 0 : false;
      if (!hasActors) continue;
      night.step = step;
      this.queueNarrative(STEP_TEXT[step], { kind: 'night', facts: { night: night.number, step } });
      return;
    }
    if (from === 'sorciere') {
      this.applyWitchActions();
      this.resolveNightDeaths();
      return;
    }
    night.step = 'sorciere';
    this.applyWitchActions();
    this.resolveNightDeaths();
  }

  private recordSpyObservations(): void {
    const night = this.requireNight();
    if (night.step !== 'loups') return;
    const votes = this.wolfVotes();
    for (const girl of this.livingByRole('petite_fille')) {
      const action = night.actions[girl.id];
      if (action?.type !== 'spy' || !action.enabled) continue;
      for (const vote of votes) {
        const alreadySeen = girl.spyObservations.some((observation) => observation.night === night.number
          && observation.voterId === vote.voterId
          && observation.targetId === vote.targetId);
        if (!alreadySeen) {
          girl.spyObservations.push({ night: night.number, voterId: vote.voterId, targetId: vote.targetId });
        }
      }
    }
  }

  private completeWolfStep(): void {
    const night = this.requireNight();
    for (const player of this.livingByRole('petite_fille')) {
      const observations = player.spyObservations.filter((observation) => observation.night === night.number);
      if (observations.length === 0) continue;
      const summary = observations.map((observation) => {
        const voter = this.requirePlayer(observation.voterId);
        const target = this.requirePlayer(observation.targetId);
        return `${voter.name} → ${target.name}`;
      }).join(', ');
      this.addPrivateNote(player, `Vous avez observé les loups : ${summary}.`);
    }
    this.moveToNextStep('loups');
  }

  private applyWitchActions(): void {
    const night = this.requireNight();
    for (const witch of this.livingByRole('sorciere')) {
      const action = night.actions[witch.id];
      if (action?.type !== 'witch') continue;
      if (action.healTargetId && witch.potions.heal) {
        witch.potions.heal = false;
        night.healed = true;
        this.addPrivateNote(witch, 'Vous avez utilisé votre potion de guérison.');
      }
      if (action.poisonTargetId && witch.potions.poison) {
        witch.potions.poison = false;
        night.poisonedIds.push(action.poisonTargetId);
        this.addPrivateNote(witch, `Vous avez versé le poison sur ${this.requirePlayer(action.poisonTargetId).name}.`);
      }
    }
  }

  private resolveNightDeaths(): void {
    const night = this.requireNight();
    const deaths: DeathEntry[] = night.poisonedIds.map((id) => ({ id, cause: 'poison' }));
    if (night.wolfTargetId && !night.healed) deaths.push({ id: night.wolfTargetId, cause: 'wolf' });
    const killed = this.resolveDeaths(deaths.filter(({ id }) => this.requirePlayer(id).alive));
    this.recordNightDeaths(killed);
    this.concludeNight();
  }

  private concludeNight(): void {
    const night = this.requireNight();
    this.state.lastNightDeadIds = [...night.deadIds];
    const deadPlayers = night.deadIds.map((id) => this.requirePlayer(id));
    const deadNames = deadPlayers.map((player) => player.name);
    const deadLabels = deadPlayers.map((player) => this.state.settings.revealRoleOnDeath
      ? `${player.name} (${ROLES[player.roleId ?? 'villageois'].name})`
      : player.name);
    this.state.night = null;
    this.state.phase = 'day';
    const text = deadNames.length > 0
      ? `Le soleil se lève sur Thiercelieux. Cette nuit, ${this.formatNames(deadLabels)} ${deadNames.length > 1 ? 'ont été découverts sans vie' : 'a été découvert sans vie'}.`
      : 'Le soleil se lève sur Thiercelieux. Étrangement, personne n’est mort cette nuit.';
    this.queueNarrative(text, {
      kind: 'dawn',
      facts: {
        day: this.state.day,
        dead: deadPlayers.map((player) => ({
          name: player.name,
          role: this.state.settings.revealRoleOnDeath ? ROLES[player.roleId ?? 'villageois'].name : null,
        })),
        night: night.number,
      },
    }, 'day');
    this.clearHuntersWithoutTargets();
    if (this.state.pendingHunters.length > 0) {
      this.state.phase = 'hunter';
      this.state.hunterReturn = 'night';
      this.queueNarrative(this.state.settings.revealRoleOnDeath
        ? 'Le Chasseur doit répliquer avant de rendre l’âme.'
        : 'Une action doit encore être résolue avant que le village ne continue.', {
        kind: 'dawn',
        facts: { day: this.state.day, night: night.number },
      });
      return;
    }
    this.continueAfterNightActions();
  }

  private clearHuntersWithoutTargets(): void {
    const pending: string[] = [];
    for (const id of this.state.pendingHunters) {
      if (this.livingPlayers().some((player) => player.id !== id)) {
        pending.push(id);
      } else {
        this.requirePlayer(id).hasShot = true;
      }
    }
    this.state.pendingHunters = pending;
  }

  private queueMayorSuccession(returnPhase: 'night' | 'vote'): void {
    const mayorId = this.state.pendingMayorSuccessorId;
    if (!mayorId) return;
    const mayor = this.requirePlayer(mayorId);
    this.state.phase = 'succession';
    this.state.successionReturn = returnPhase;
    this.queueNarrative(`${mayor.name} doit désigner son successeur avant de quitter le village.`, {
      kind: 'mayor',
      facts: { day: this.state.day, mayor: mayor.name },
    });
  }

  private finishMayorSuccession(successorId: string | null): void {
    const previousId = this.state.pendingMayorSuccessorId;
    if (!previousId) throw new GameError('Aucune succession de maire n’est en attente.', 409);
    const previous = this.requirePlayer(previousId);
    const returnPhase = this.state.successionReturn;
    if (successorId) {
      const successor = this.requirePlayer(successorId);
      this.state.mayorId = successor.id;
      this.queueNarrative(`${previous.name} désigne ${successor.name} comme nouveau maire.`, {
        kind: 'mayor',
        facts: { day: this.state.day, mayor: previous.name, successor: successor.name },
      }, 'succession');
    } else {
      this.state.mayorId = null;
      this.queueNarrative('La succession du maire est passée sans successeur.', {
        kind: 'mayor',
        facts: { day: this.state.day, mayor: previous.name, successor: null },
      }, 'succession');
    }
    this.state.pendingMayorSuccessorId = null;
    this.state.phase = returnPhase === 'night' ? 'day' : 'reveal';
  }

  private continueAfterNightActions(): void {
    if (this.state.pendingHunters.length > 0) return;
    if (this.applyWinnerIfAny()) return;
    if (this.state.pendingMayorSuccessorId) {
      this.queueMayorSuccession('night');
      return;
    }
    this.state.phase = 'day';
  }

  private continueAfterHunters(): void {
    this.clearHuntersWithoutTargets();
    if (this.state.pendingHunters.length > 0) return;
    if (this.state.hunterReturn === 'night') {
      this.continueAfterNightActions();
    } else if (this.state.hunterReturn === 'vote') {
      this.continueAfterVote();
    }
  }

  private resolveDeaths(initialEntries: DeathEntry[]): string[] {
    const queue = [...initialEntries];
    const killed: string[] = [];
    const protectedIds = queue.some((entry) => entry.cause === 'wolf') ? this.nightProtectionTargetIds() : new Set<string>();
    while (queue.length > 0) {
      const entry = queue.shift();
      if (!entry) continue;
      const player = this.state.players.find((candidate) => candidate.id === entry.id);
      if (!player || !player.alive) continue;
      if (entry.cause === 'wolf' && protectedIds.has(entry.id)) continue;
      player.alive = false;
      killed.push(entry.id);
      if (this.state.mayorId === entry.id && !this.state.pendingMayorSuccessorId) {
        this.state.pendingMayorSuccessorId = entry.id;
      }
      for (const loverId of player.lovers) {
        const lover = this.state.players.find((candidate) => candidate.id === loverId);
        if (lover?.alive) queue.push({ id: loverId, cause: 'grief' });
      }
      if (player.roleId === 'chasseur' && !player.hasShot && !this.state.pendingHunters.includes(entry.id)) {
        this.state.pendingHunters.push(entry.id);
      }
    }
    return killed;
  }

  private nightProtectionTargetIds(): Set<string> {
    const targetIds = new Set<string>();
    const night = this.state.night;
    if (!night) return targetIds;
    for (const player of this.state.players) {
      if (player.roleId !== 'salvateur') continue;
      const action = night.actions[player.id];
      if (action?.type === 'salvateur') targetIds.add(action.targetId);
    }
    return targetIds;
  }

  private recordNightDeaths(killed: string[]): void {
    if (!this.state.night) return;
    this.state.night.deadIds.push(...killed.filter((id) => !this.state.night?.deadIds.includes(id)));
  }

  private applyWinnerIfAny(): boolean {
    const winner = this.determineWinner();
    if (!winner) return false;
    this.state.winner = winner;
    this.state.phase = 'game_over';
    this.state.pendingHunters = [];
    this.state.pendingMayorSuccessorId = null;
    const text = winner === 'amoureux'
      ? 'Le Loup-Garou et le Villageois amoureux sont les seuls survivants. Les amoureux gagnent ensemble cette partie.'
      : winner === 'loups'
        ? 'Le dernier Villageois a été éliminé. Les Loups-Garous l’emportent.'
        : winner === 'village'
          ? 'Le dernier Loup-Garou a été démasqué. Le village de Thiercelieux est sauvé.'
          : 'La partie se termine sans vainqueur.';
    this.queueNarrative(text, { kind: 'game_over', facts: { winner, day: this.state.day } });
    return true;
  }

  private determineWinner(): Winner | null {
    const living = this.livingPlayers();
    if (living.length === 0) return 'egalite';
    const wolves = living.filter((player) => isWolf(player.roleId)).length;
    const [first, second] = living;
    if (living.length === 2 && first && second && first.lovers.includes(second.id) && isWolf(first.roleId) !== isWolf(second.roleId)) return 'amoureux';
    if (wolves === 0) return 'village';
    if (wolves === living.length) return 'loups';
    return null;
  }

  private linkLovers(firstId: string, secondId: string): void {
    const first = this.requirePlayer(firstId);
    const second = this.requirePlayer(secondId);
    if (!first.lovers.includes(secondId)) first.lovers.push(secondId);
    if (!second.lovers.includes(firstId)) second.lovers.push(firstId);
    this.addPrivateNote(first, `Cupidon vous a lié à ${second.name}. Si l’un de vous meurt, l’autre meurt aussi.`);
    this.addPrivateNote(second, `Cupidon vous a lié à ${first.name}. Si l’un de vous meurt, l’autre meurt aussi.`);
  }

  private wolfVotes() {
    const night = this.requireNight();
    return this.livingByRole('loup').flatMap((wolf) => {
      const action = night.actions[wolf.id];
      if (action?.type !== 'wolf') return [];
      const target = this.state.players.find((player) => player.id === action.targetId);
      if (!target) return [];
      return [{ voterId: wolf.id, voterName: wolf.name, targetId: target.id, targetName: target.name }];
    });
  }

  private hasAction(playerId: string, type: NightAction['type']): boolean {
    return this.state.night?.actions[playerId]?.type === type;
  }

  private isDone(playerId: string, type: NightAction['type']): boolean {
    return this.hasAction(playerId, type) || Boolean(this.state.night?.skippedIds.includes(playerId));
  }

  private emptyNight(number: number, extraCardRoleIds: RoleId[]): NightState {
    return {
      number,
      step: 'thief',
      extraCardRoleIds,
      thiefQueue: [],
      currentThiefId: null,
      actions: {},
      skippedIds: [],
      wolfTargetId: null,
      healed: false,
      poisonedIds: [],
      deadIds: [],
    };
  }

  private livingPlayers(): Player[] {
    return this.state.players.filter((player) => player.alive);
  }

  private livingByRole(roleId: RoleId): Player[] {
    return this.livingPlayers().filter((player) => player.roleId === roleId);
  }

  private requireLobby(): void {
    if (this.state.phase !== 'lobby') throw new GameError('Cette modification est réservée au salon.', 409);
  }

  private requireNight(): NightState {
    if (!this.state.night) throw new GameError('Aucune nuit en cours.', 409);
    return this.state.night;
  }

  private requirePlayer(playerId: string): Player {
    const player = this.state.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new GameError('Joueur introuvable.', 404);
    return player;
  }

  private requireClient(clientId: string): Client {
    const client = this.state.clients.find((candidate) => candidate.id === clientId);
    if (!client) throw new GameError('Écran introuvable.', 404);
    return client;
  }

  private addPrivateNote(player: Player, text: string): void {
    player.privateNotes.push({ id: createId(), day: this.state.day, text, createdAt: new Date().toISOString() });
    player.privateNotes = player.privateNotes.slice(-60);
  }

  private queueNarrative(text: string, context: NarratorContext, phase?: NarrativeItem['phase']): void {
    this.pendingNarratives.push({ text, context, phase: phase ?? null });
  }

  private commit(): void {
    this.state.revision += 1;
    this.state.updatedAt = new Date().toISOString();
    const narratives = this.pendingNarratives.splice(0);
    const items: Array<{ item: NarrativeItem; context: NarratorContext }> = [];
    for (const pending of narratives) {
      const item: NarrativeItem = {
        id: createId(),
        day: this.state.day,
        phase: pending.phase ?? this.state.phase,
        text: pending.text,
        createdAt: new Date().toISOString(),
        audioStatus: 'pending',
        audioFile: null,
        playedBy: [],
      };
      this.state.narrative.push(item);
      items.push({ item, context: pending.context });
    }
    this.state.narrative = this.state.narrative.slice(-100);
    this.hooks.onChange();
    for (const { item, context } of items) this.hooks.onNarrative(item, context);
  }

  private shuffle<T>(values: T[]): T[] {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = Math.floor(this.random() * (index + 1));
      [result[index], result[other]] = [result[other] as T, result[index] as T];
    }
    return result;
  }

  private formatNames(names: string[]): string {
    if (names.length <= 1) return names[0] ?? '';
    return `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
  }
}
