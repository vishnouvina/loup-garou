export const ROLE_IDS = [
  'chasseur',
  'cupidon',
  'loup',
  'petite_fille',
  'villageois',
  'sorciere',
  'voleur',
  'voyante',
  'salvateur',
] as const;

export const CURRENT_RULES_VERSION = 1;

export type RoleId = (typeof ROLE_IDS)[number];
export type Team = 'village' | 'loups';
export type Phase = 'lobby' | 'mayor' | 'night' | 'day' | 'vote' | 'reveal' | 'hunter' | 'succession' | 'game_over';
export type PublicPhase = Phase | 'waiting';
export type NightStep = 'thief' | 'cupid' | 'salvateur' | 'loups' | 'voyante' | 'sorciere';
export type Winner = 'village' | 'loups' | 'amoureux' | 'egalite';

export interface RoleDefinition {
  id: RoleId;
  name: string;
  team: Team;
  description: string;
  rule: string;
  accent: string;
}

export interface PrivateNote {
  id: string;
  day: number;
  text: string;
  createdAt: string;
}

export interface Potions {
  heal: boolean;
  poison: boolean;
}

export interface SpyObservation {
  night: number;
  voterId: string;
  targetId: string;
}

export interface Player {
  id: string;
  name: string;
  photo: string | null;
  pinSalt: string;
  pinHash: string;
  pinFailures: number;
  pinLockedUntil: string | null;
  pinLastFailureAt: string | null;
  roleId: RoleId | null;
  originalRoleId: RoleId | null;
  alive: boolean;
  lovers: string[];
  potions: Potions;
  hasShot: boolean;
  salvateurLastTargetId: string | null;
  salvateurLastNight: number;
  spyObservations: SpyObservation[];
  privateNotes: PrivateNote[];
  createdAt: string;
}

export interface Client {
  id: string;
  token: string;
  name: string;
  playerId: string | null;
  connected: boolean;
  createdAt: string;
  lastSeen: string;
}

export type NightAction =
  | { type: 'thief'; keep: boolean; extraIndex: number | null }
  | { type: 'cupid'; loverIds: [string, string] }
  | { type: 'salvateur'; targetId: string }
  | { type: 'wolf'; targetId: string }
  | { type: 'spy'; enabled: boolean }
  | { type: 'seer'; targetId: string }
  | { type: 'witch'; healTargetId: string | null; poisonTargetId: string | null };

export interface NightState {
  number: number;
  step: NightStep;
  extraCardRoleIds: RoleId[];
  thiefQueue: string[];
  currentThiefId: string | null;
  actions: Record<string, NightAction>;
  skippedIds: string[];
  wolfTargetId: string | null;
  healed: boolean;
  poisonedIds: string[];
  deadIds: string[];
}

export interface VoteResult {
  day: number;
  votes: Record<string, string>;
  voteCounts: Record<string, number>;
  eliminatedId: string | null;
  deadIds: string[];
  tie: boolean;
  tieBrokenByMayor: boolean;
  global: boolean;
}

export interface MayorResult {
  round: number;
  votes: Record<string, string>;
  voteCounts: Record<string, number>;
  candidateIds: string[];
  mayorId: string | null;
  tie: boolean;
}

export interface NarrativeItem {
  id: string;
  day: number;
  phase: Phase;
  text: string;
  createdAt: string;
  audioStatus: 'pending' | 'ready' | 'error' | 'disabled' | 'stale';
  audioFile: string | null;
  playedBy: string[];
}

export interface GameSettings {
  revealRoleOnDeath: boolean;
  sharedScreenMode: boolean;
}

export interface GameState {
  version: 1;
  rulesVersion: number;
  revision: number;
  roomCode: string;
  phase: Phase;
  day: number;
  expectedPlayers: number;
  roleCounts: Record<RoleId, number>;
  players: Player[];
  clients: Client[];
  masterClientId: string | null;
  mayorId: string | null;
  pendingMayorSuccessorId: string | null;
  successionReturn: 'night' | 'vote';
  mayorRound: number;
  mayorCandidateIds: string[];
  mayorResults: MayorResult[];
  night: NightState | null;
  votes: Record<string, string>;
  villageTieCandidateIds: string[];
  lastVoteResult: VoteResult | null;
  lastNightDeadIds: string[];
  pendingHunters: string[];
  hunterReturn: 'night' | 'vote';
  winner: Winner | null;
  settings: GameSettings;
  narrative: NarrativeItem[];
  createdAt: string;
  updatedAt: string;
}

export interface PublicPlayer {
  id: string;
  name: string;
  photo: string | null;
  alive: boolean;
  connected: boolean;
  claimed: boolean;
  revealedRole: RoleDefinition | null;
  hasVoted: boolean;
  isMayor: boolean;
}

export interface PublicClient {
  id: string;
  name: string;
  connected: boolean;
  lastSeen: string;
  claimed: boolean;
  playerName: string | null;
  isMaster: boolean;
}

export interface PublicNarrativeItem {
  id: string;
  day: number;
  phase: PublicPhase;
  text: string;
  createdAt: string;
}

export interface PublicState {
  revision: number;
  roomCode: string;
  phase: PublicPhase;
  day: number;
  expectedPlayers: number;
  roleCounts: Record<RoleId, number>;
  deckSize: number;
  extraCardCount: number;
  players: PublicPlayer[];
  clients: PublicClient[];
  masterClientId: string | null;
  mayorId: string | null;
  pendingMayorSuccessorId: string | null;
  mayorRound: number;
  mayorCandidateIds: string[];
  mayorResults: MayorResult[];
  night: { number: number; step: NightStep } | null;
  votes: Record<string, string>;
  ballotCount: number;
  villageTieCandidateIds: string[];
  lastVoteResult: VoteResult | null;
  lastNightDeadIds: string[];
  pendingHunters: string[];
  winner: Winner | null;
  settings: GameSettings;
  narrative: PublicNarrativeItem[];
  serverTime: string;
}

export interface WolfVoteView {
  voterId: string;
  voterName: string;
  targetId: string;
  targetName: string;
}

export interface PlayerPrivateView {
  playerId: string | null;
  playerName: string | null;
  role: RoleDefinition | null;
  originalRole: RoleDefinition | null;
  loverIds: string[];
  wolfAllyIds: string[];
  potions: Potions | null;
  notes: PrivateNote[];
  extraCards: RoleDefinition[];
  wolfVotes: WolfVoteView[];
  spyEnabled: boolean;
  spyObservations: SpyObservation[];
  witchVictimIds: string[];
  salvateurPreviousTargetId: string | null;
  voteTargetId: string | null;
  hunterPending: boolean;
  mayorSuccessionPending: boolean;
  actionSubmitted: boolean;
  actionSkipped: boolean;
}

export interface PrivateState extends PlayerPrivateView {
  clientId: string;
  clientName: string;
  isMaster: boolean;
  masterActionPending: boolean;
  sharedPlayers: PlayerPrivateView[];
  wolfTieTargets: Array<{ targetId: string; targetName: string }>;
  audioQueue: Array<{ id: string; text: string; audioUrl: string | null; status: NarrativeItem['audioStatus'] }>;
}

export interface ClientState {
  public: PublicState;
  you: PrivateState;
}

export interface NarratorContext {
  kind: 'night' | 'dawn' | 'vote' | 'mayor' | 'game_over' | 'lobby';
  facts: Record<string, unknown>;
}

export interface Narrator {
  process(item: NarrativeItem, context: NarratorContext): void;
  readonly status: { hasApiKey: boolean; lastError: string | null };
}
