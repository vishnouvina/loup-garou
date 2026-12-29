export const ROLE_IDS = [
  'chasseur',
  'cupidon',
  'loup',
  'petite_fille',
  'villageois',
  'sorciere',
  'voleur',
  'voyante',
] as const;

export type RoleId = (typeof ROLE_IDS)[number];
export type Team = 'village' | 'loups';
export type Phase = 'lobby' | 'night' | 'day' | 'vote' | 'reveal' | 'hunter' | 'game_over';
export type NightStep = 'thief' | 'cupid' | 'loups' | 'voyante' | 'sorciere';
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

export interface Player {
  id: string;
  name: string;
  photo: string | null;
  pinSalt: string;
  pinHash: string;
  roleId: RoleId | null;
  originalRoleId: RoleId | null;
  alive: boolean;
  lovers: string[];
  potions: Potions;
  hasShot: boolean;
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
  | { type: 'wolf'; targetId: string; suspectId: string | null }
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
  spottedIds: string[];
  healed: boolean;
  poisonedIds: string[];
  deadIds: string[];
}

export interface VoteResult {
  day: number;
  votes: Record<string, string>;
  eliminatedId: string | null;
  deadIds: string[];
  tie: boolean;
}

export interface NarrativeItem {
  id: string;
  day: number;
  phase: Phase;
  text: string;
  createdAt: string;
  audioStatus: 'pending' | 'ready' | 'error' | 'disabled';
  audioFile: string | null;
  playedBy: string[];
}

export interface GameSettings {
  revealRoleOnDeath: boolean;
  sharedScreenMode: boolean;
}

export interface GameState {
  version: 1;
  revision: number;
  roomCode: string;
  phase: Phase;
  day: number;
  expectedPlayers: number;
  roleCounts: Record<RoleId, number>;
  players: Player[];
  clients: Client[];
  masterClientId: string | null;
  night: NightState | null;
  votes: Record<string, string>;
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
}

export interface PublicClient {
  id: string;
  name: string;
  connected: boolean;
  claimed: boolean;
  playerName: string | null;
  isMaster: boolean;
}

export interface PublicState {
  revision: number;
  roomCode: string;
  phase: Phase;
  day: number;
  expectedPlayers: number;
  roleCounts: Record<RoleId, number>;
  deckSize: number;
  extraCardCount: number;
  players: PublicPlayer[];
  clients: PublicClient[];
  masterClientId: string | null;
  night: { number: number; step: NightStep } | null;
  votes: Record<string, string>;
  lastVoteResult: VoteResult | null;
  lastNightDeadIds: string[];
  pendingHunters: string[];
  winner: Winner | null;
  settings: GameSettings;
  narrative: Array<Pick<NarrativeItem, 'id' | 'day' | 'phase' | 'text' | 'createdAt'>>;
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
  spyTargetId: string | null;
  witchVictimIds: string[];
  voteTargetId: string | null;
  hunterPending: boolean;
  actionSubmitted: boolean;
  actionSkipped: boolean;
}

export interface PrivateState extends PlayerPrivateView {
  clientId: string;
  clientName: string;
  isMaster: boolean;
  sharedPlayers: PlayerPrivateView[];
  wolfTieTargets: Array<{ targetId: string; targetName: string }>;
  audioQueue: Array<{ id: string; text: string; audioUrl: string | null; status: NarrativeItem['audioStatus'] }>;
}

export interface ClientState {
  public: PublicState;
  you: PrivateState;
}

export interface NarratorContext {
  kind: 'night' | 'dawn' | 'vote' | 'game_over' | 'lobby';
  facts: Record<string, unknown>;
}

export interface Narrator {
  process(item: NarrativeItem, context: NarratorContext): void;
  readonly status: { hasApiKey: boolean; lastError: string | null };
}
