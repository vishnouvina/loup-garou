import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInitialState } from './engine.js';
import { DEFAULT_ROLE_COUNTS, normalizeRoleCounts } from './roles.js';
import { CURRENT_RULES_VERSION, type GameState } from './types.js';

export interface AppConfig {
  apiKey: string;
  llmModel: string;
  ttsModel: string;
  ttsVoiceId: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  apiKey: '',
  llmModel: 'mistral-small-latest',
  ttsModel: 'voxtral-mini-tts-3-0',
  ttsVoiceId: 'voice_3159',
};

function migrateState(state: GameState): GameState {
  if (typeof state.rulesVersion !== 'number' || !Number.isInteger(state.rulesVersion) || state.rulesVersion < 1) {
    state.rulesVersion = CURRENT_RULES_VERSION;
  }
  if (state.rulesVersion > CURRENT_RULES_VERSION) {
    throw new Error('La sauvegarde utilise une version de règles plus récente que le moteur.');
  }
  state.roleCounts ??= { ...DEFAULT_ROLE_COUNTS };
  state.roleCounts.salvateur ??= 0;
  if (state.phase === 'lobby') {
    state.roleCounts = normalizeRoleCounts(state.roleCounts);
  }
  state.mayorId ??= null;
  state.pendingMayorSuccessorId ??= null;
  state.successionReturn ??= 'night';
  state.mayorRound ??= 1;
  state.mayorCandidateIds ??= [];
  state.mayorResults ??= [];
  for (const result of state.mayorResults) {
    result.votes ??= {};
    result.voteCounts ??= Object.values(result.votes).reduce<Record<string, number>>((counts, targetId) => {
      counts[targetId] = (counts[targetId] ?? 0) + 1;
      return counts;
    }, {});
  }
  for (const player of state.players) {
    player.photo ??= null;
    player.pinSalt ??= '';
    player.pinHash ??= '';
    player.pinFailures ??= 0;
    player.pinLockedUntil ??= null;
    player.roleId ??= null;
    player.originalRoleId ??= null;
    player.alive ??= true;
    player.lovers ??= [];
    const potions = player.potions as Partial<GameState['players'][number]['potions']> | undefined;
    player.potions = { heal: potions?.heal ?? true, poison: potions?.poison ?? true };
    player.hasShot ??= false;
    player.salvateurLastTargetId ??= null;
    player.salvateurLastNight ??= 0;
    player.spyObservations ??= [];
    player.privateNotes ??= [];
    player.createdAt ??= new Date().toISOString();
    if (player.pinFailures > 0 && !player.pinLastFailureAt) {
      player.pinLastFailureAt = player.pinLockedUntil ?? player.createdAt;
    } else {
      player.pinLastFailureAt ??= null;
    }
  }
  for (const client of state.clients) {
    client.playerId ??= null;
    client.connected ??= false;
    client.lastSeen ??= client.createdAt ?? new Date().toISOString();
    client.createdAt ??= client.lastSeen;
  }
  state.votes ??= {};
  state.night ??= null;
  state.narrative ??= [];
  state.pendingHunters ??= [];
  state.lastNightDeadIds ??= [];
  state.villageTieCandidateIds ??= [];
  if (state.lastVoteResult) {
    state.lastVoteResult.voteCounts ??= Object.values(state.lastVoteResult.votes ?? {}).reduce<Record<string, number>>((counts, targetId) => {
      counts[targetId] = (counts[targetId] ?? 0) + 1;
      return counts;
    }, {});
    state.lastVoteResult.tieBrokenByMayor ??= false;
    state.lastVoteResult.global ??= false;
  }
  const settings = (state.settings ?? {}) as Partial<GameState['settings']>;
  state.settings = {
    revealRoleOnDeath: settings.revealRoleOnDeath ?? true,
    sharedScreenMode: settings.sharedScreenMode ?? false,
  };
  return state;
}

export class LocalStorage {
  readonly stateFile: string;
  readonly configFile: string;
  readonly audioDir: string;
  readonly photoDir: string;
  recoveryWarning: string | null = null;

  constructor(readonly dataDir: string) {
    this.stateFile = path.join(dataDir, 'game.json');
    this.configFile = path.join(dataDir, 'config.json');
    this.audioDir = path.join(dataDir, 'audio');
    this.photoDir = path.join(dataDir, 'photos');
    mkdirSync(this.audioDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.photoDir, { recursive: true, mode: 0o700 });
  }

  loadState(): GameState {
    if (!existsSync(this.stateFile)) return createInitialState();
    let state: GameState;
    try {
      const parsed = JSON.parse(readFileSync(this.stateFile, 'utf8')) as GameState;
      if (parsed.version !== 1 || !Array.isArray(parsed.players) || !Array.isArray(parsed.clients)) {
        throw new Error('Le fichier de partie local est invalide.');
      }
      state = migrateState(parsed);
    } catch {
      const backup = `${this.stateFile}.corrupt`;
      let backedUp = false;
      try {
        renameSync(this.stateFile, backup);
        backedUp = true;
      } catch {}
      this.warnRecovery(backedUp
        ? 'La sauvegarde était illisible. Elle est conservée dans game.json.corrupt et une nouvelle partie a été créée.'
        : 'La sauvegarde était illisible et sa copie de secours a échoué. Une nouvelle partie a été créée.');
      return createInitialState();
    }
    let photosMigrated = false;
    for (const player of state.players) {
      if (!player.photo?.startsWith('data:image/')) continue;
      try {
        player.photo = this.savePhoto(player.id, player.photo);
        photosMigrated = true;
      } catch {
        player.photo = null;
        this.warnRecovery('Certaines photos étaient invalides et ont été retirées lors de la migration.');
      }
    }
    if (photosMigrated) {
      try { this.saveState(state); } catch {
        this.warnRecovery('Les photos ont été migrées, mais la sauvegarde de l’état n’a pas pu être réécrite.');
      }
    }
    return state;
  }

  saveState(state: GameState): void {
    this.atomicWrite(this.stateFile, JSON.stringify(state, null, 2));
    this.pruneAudio(state);
  }

  loadConfig(): AppConfig {
    if (!existsSync(this.configFile)) return { ...DEFAULT_CONFIG };
    try {
      const parsed = JSON.parse(readFileSync(this.configFile, 'utf8')) as Partial<AppConfig>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Configuration invalide.');
      return {
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
        llmModel: typeof parsed.llmModel === 'string' ? parsed.llmModel : DEFAULT_CONFIG.llmModel,
        ttsModel: typeof parsed.ttsModel === 'string' ? parsed.ttsModel : DEFAULT_CONFIG.ttsModel,
        ttsVoiceId: typeof parsed.ttsVoiceId === 'string' ? parsed.ttsVoiceId : DEFAULT_CONFIG.ttsVoiceId,
      };
    } catch {
      const backup = `${this.configFile}.corrupt`;
      let backedUp = false;
      try {
        renameSync(this.configFile, backup);
        backedUp = true;
      } catch {}
      this.warnRecovery(backedUp
        ? 'La configuration était illisible. Elle est conservée dans config.json.corrupt et les valeurs par défaut ont été restaurées.'
        : 'La configuration était illisible et sa copie de secours a échoué. Les valeurs par défaut ont été restaurées.');
      return { ...DEFAULT_CONFIG };
    }
  }

  saveConfig(config: AppConfig): void {
    this.atomicWrite(this.configFile, JSON.stringify(config, null, 2));
  }

  savePhoto(playerId: string, dataUrl: string): string {
    if (!/^[a-f0-9]{32}$/.test(playerId)) throw new Error('Identifiant de profil invalide.');
    const match = /^data:image\/(jpeg|png|webp);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!match) throw new Error('Photo invalide.');
    const extension = match[1]!.toLowerCase() === 'jpeg' ? 'jpg' : match[1]!.toLowerCase();
    const content = Buffer.from(match[2]!.replace(/\s/g, ''), 'base64');
    if (content.length === 0 || content.length > 400_000) throw new Error('Photo invalide.');
    const filename = `${playerId}.${extension}`;
    this.atomicWrite(path.join(this.photoDir, filename), content);
    return filename;
  }

  readPhoto(playerId: string, filename: string): { content: Buffer; contentType: string } {
    if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename) || !filename.startsWith(`${playerId}.`)) {
      throw new Error('Photo invalide.');
    }
    const extension = filename.split('.').at(-1);
    const contentType = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
    return { content: readFileSync(path.join(this.photoDir, filename)), contentType };
  }

  deletePhoto(filename: string): void {
    if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) return;
    try { unlinkSync(path.join(this.photoDir, filename)); } catch {}
  }

  saveAudio(id: string, audio: Buffer): string {
    this.assertAudioId(id);
    const filename = `${id}.mp3`;
    this.atomicWrite(path.join(this.audioDir, filename), audio);
    return filename;
  }

  readAudio(filename: string): Buffer {
    this.assertAudioId(filename.replace(/\.mp3$/, ''));
    if (!/^[a-f0-9]+\.mp3$/.test(filename)) throw new Error('Fichier audio invalide.');
    return readFileSync(path.join(this.audioDir, filename));
  }

  private pruneAudio(state: GameState): void {
    const keep = new Set(state.narrative.map((item) => item.audioFile).filter((file): file is string => Boolean(file)));
    for (const file of readdirSync(this.audioDir)) {
      if (!file.endsWith('.mp3') || keep.has(file)) continue;
      try { unlinkSync(path.join(this.audioDir, file)); } catch {}
    }
  }

  private warnRecovery(message: string): void {
    this.recoveryWarning = this.recoveryWarning ? `${this.recoveryWarning} ${message}` : message;
  }

  private atomicWrite(filePath: string, content: string | Buffer): void {
    const temporary = `${filePath}.${process.pid}.tmp`;
    writeFileSync(temporary, content, { mode: 0o600 });
    renameSync(temporary, filePath);
  }

  private assertAudioId(id: string): void {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Identifiant audio invalide.');
  }
}
