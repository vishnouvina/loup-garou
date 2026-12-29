import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInitialState } from './engine.js';
import { DEFAULT_ROLE_COUNTS, normalizeRoleCounts } from './roles.js';
import type { GameState } from './types.js';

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
  state.roleCounts ??= { ...DEFAULT_ROLE_COUNTS };
  if (state.phase === 'lobby') {
    state.roleCounts = normalizeRoleCounts(state.roleCounts);
  }
  state.mayorId ??= null;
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
  for (const player of state.players) player.spyObservations ??= [];
  for (const client of state.clients) client.lastSeen ??= client.createdAt ?? new Date().toISOString();
  state.villageTieCandidateIds ??= [];
  if (state.lastVoteResult) {
    state.lastVoteResult.tieBrokenByMayor ??= false;
    state.lastVoteResult.global ??= false;
  }
  const settings = state.settings as Partial<GameState['settings']>;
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

  constructor(readonly dataDir: string) {
    this.stateFile = path.join(dataDir, 'game.json');
    this.configFile = path.join(dataDir, 'config.json');
    this.audioDir = path.join(dataDir, 'audio');
    mkdirSync(this.audioDir, { recursive: true, mode: 0o700 });
  }

  loadState(): GameState {
    if (!existsSync(this.stateFile)) return createInitialState();
    const parsed = JSON.parse(readFileSync(this.stateFile, 'utf8')) as GameState;
    if (parsed.version !== 1 || !Array.isArray(parsed.players) || !Array.isArray(parsed.clients)) {
      throw new Error('Le fichier de partie local est invalide.');
    }
    return migrateState(parsed);
  }

  saveState(state: GameState): void {
    this.atomicWrite(this.stateFile, JSON.stringify(state, null, 2));
  }

  loadConfig(): AppConfig {
    if (!existsSync(this.configFile)) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(readFileSync(this.configFile, 'utf8')) as Partial<AppConfig>;
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      llmModel: typeof parsed.llmModel === 'string' ? parsed.llmModel : DEFAULT_CONFIG.llmModel,
      ttsModel: typeof parsed.ttsModel === 'string' ? parsed.ttsModel : DEFAULT_CONFIG.ttsModel,
      ttsVoiceId: typeof parsed.ttsVoiceId === 'string' ? parsed.ttsVoiceId : DEFAULT_CONFIG.ttsVoiceId,
    };
  }

  saveConfig(config: AppConfig): void {
    this.atomicWrite(this.configFile, JSON.stringify(config, null, 2));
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

  private atomicWrite(filePath: string, content: string | Buffer): void {
    const temporary = `${filePath}.${process.pid}.tmp`;
    writeFileSync(temporary, content, { mode: 0o600 });
    renameSync(temporary, filePath);
  }

  private assertAudioId(id: string): void {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Identifiant audio invalide.');
  }
}
