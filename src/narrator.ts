import type { AppConfig, LocalStorage } from './storage.js';
import type { NarrativeItem, Narrator, NarratorContext } from './types.js';

const ATMOSPHERES = [
  'Un silence épais enveloppe Thiercelieux.',
  'Le vent se lève doucement sur le village.',
  'La forêt écoute les pas de ceux qui veillent.',
  'Une lumière fragile se pose sur les toits.',
] as const;

interface ChatResponse {
  choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
}

interface SpeechResponse {
  audio_data?: string;
}

interface RewriteResult {
  text: string;
  atmosphereIndex: number | null;
  warning: string | null;
}

export class MistralNarrator implements Narrator {
  lastError: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  private revision = 0;
  private lastAtmosphereIndex: number | null = null;
  private pending: Array<{ item: NarrativeItem; context: NarratorContext; revision: number }> = [];

  constructor(
    private readonly getConfig: () => AppConfig,
    private readonly storage: LocalStorage,
    private readonly onUpdate: () => void,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get status() {
    return { hasApiKey: Boolean(this.getConfig().apiKey), lastError: this.lastError };
  }

  process(item: NarrativeItem, context: NarratorContext): void {
    const revision = ++this.revision;
    for (const pending of this.pending) pending.item.audioStatus = 'stale';
    this.pending.push({ item, context, revision });
    this.queue = this.queue.then(() => this.drain()).catch(() => {
      this.lastError = 'Le narrateur local a rencontré une erreur.';
      this.onUpdate();
    });
  }

  private async drain(): Promise<void> {
    const batch = this.pending.splice(0);
    const current = batch.at(-1);
    if (!current) return;
    for (const stale of batch.slice(0, -1)) stale.item.audioStatus = 'stale';
    if (batch.length > 1) this.onUpdate();
    try {
      await this.generate(current.item, current.context, current.revision);
    } catch {
      current.item.audioStatus = current.revision === this.revision ? 'error' : 'stale';
      this.lastError = 'Le narrateur local a rencontré une erreur.';
      this.onUpdate();
    }
  }

  private async generate(item: NarrativeItem, context: NarratorContext, revision: number): Promise<void> {
    if (revision !== this.revision) {
      item.audioStatus = 'stale';
      this.onUpdate();
      return;
    }
    const config = { ...this.getConfig() };
    if (!config.apiKey) {
      item.audioStatus = 'disabled';
      this.onUpdate();
      return;
    }

    let llmWarning: string | null = null;
    try {
      const rewritten = await this.rewrite(item.text, context, config);
      if (revision !== this.revision) {
        item.audioStatus = 'stale';
        this.onUpdate();
        return;
      }
      llmWarning = rewritten.warning;
      if (rewritten.atmosphereIndex !== null) this.lastAtmosphereIndex = rewritten.atmosphereIndex;
      if (rewritten.text !== item.text) {
        item.text = rewritten.text;
        this.onUpdate();
      }
      if (llmWarning) this.lastError = llmWarning;
    } catch {
      if (revision !== this.revision) {
        item.audioStatus = 'stale';
        this.onUpdate();
        return;
      }
      llmWarning = 'Mistral LLM est indisponible ; le texte local est conservé.';
      this.lastError = llmWarning;
    }

    try {
      const audio = await this.synthesize(item.text, config);
      if (revision !== this.revision) {
        item.audioStatus = 'stale';
        this.onUpdate();
        return;
      }
      item.audioFile = this.storage.saveAudio(item.id, audio);
      item.audioStatus = 'ready';
      this.lastError = llmWarning;
    } catch {
      if (revision !== this.revision) {
        item.audioStatus = 'stale';
        this.onUpdate();
        return;
      }
      item.audioStatus = 'error';
      this.lastError = 'Mistral TTS est indisponible ; la voix navigateur peut prendre le relais.';
    }
    this.onUpdate();
  }

  private async rewrite(fallback: string, context: NarratorContext, config: AppConfig): Promise<RewriteResult> {
    const response = await this.fetchImpl('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0.65,
        max_tokens: 8,
        messages: [
          {
            role: 'system',
            content: [
              'Tu choisis une ambiance pour une narration française de Loup-Garou.',
              'Réponds uniquement par un chiffre de 1 à 4, sans autre texte.',
              '1 = un silence épais, 2 = le vent sur le village, 3 = la forêt qui écoute, 4 = une lumière fragile sur les toits.',
              'Ne recopie aucun nom, rôle, vote, mort ou résultat dans ta réponse.',
            ].join(' '),
          },
          {
            role: 'user',
            content: `Contexte public pour choisir l’ambiance :\n${JSON.stringify(context)}\n\nTexte factuel à ne jamais modifier ni recopier :\n${fallback}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`LLM HTTP ${response.status}`);
    const data = await response.json() as ChatResponse;
    const content = data.choices?.[0]?.message?.content;
    const text = typeof content === 'string'
      ? content
      : content?.map((part) => part.text ?? '').join('') ?? '';
    const match = /^\s*[\"'«»“”"]?\s*([1-4])\b/.exec(text);
    if (!match) {
      return {
        text: fallback,
        atmosphereIndex: null,
        warning: 'Mistral LLM a renvoyé une ambiance invalide ; le texte local est conservé.',
      };
    }
    const requestedIndex = Number(match[1]) - 1;
    const atmosphereIndex = requestedIndex === this.lastAtmosphereIndex
      ? (requestedIndex + 1) % ATMOSPHERES.length
      : requestedIndex;
    return {
      text: `${ATMOSPHERES[atmosphereIndex]} ${fallback}`,
      atmosphereIndex,
      warning: null,
    };
  }

  private async synthesize(text: string, config: AppConfig): Promise<Buffer> {
    const response = await this.fetchImpl('https://api.mistral.ai/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.ttsModel,
        input: text.slice(0, 600),
        voice_id: config.ttsVoiceId,
        language: 'fr',
        response_format: 'mp3',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`TTS HTTP ${response.status}`);
    const data = await response.json() as SpeechResponse;
    if (!data.audio_data) throw new Error('Réponse TTS sans audio.');
    const audio = Buffer.from(data.audio_data, 'base64');
    if (audio.length === 0 || audio.length > 8_000_000) throw new Error('Audio TTS invalide.');
    return audio;
  }
}

export class SilentNarrator implements Narrator {
  readonly status = { hasApiKey: false, lastError: null };

  constructor(private readonly onUpdate: () => void) {}

  process(item: NarrativeItem, _context: NarratorContext): void {
    item.audioStatus = 'disabled';
    this.onUpdate();
  }
}
