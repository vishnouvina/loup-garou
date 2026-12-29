import { ROLES } from './roles.js';
import type { AppConfig, LocalStorage } from './storage.js';
import type { NarrativeItem, Narrator, NarratorContext } from './types.js';

interface ChatResponse {
  choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
}

interface SpeechResponse {
  audio_data?: string;
}

export class MistralNarrator implements Narrator {
  lastError: string | null = null;
  private queue: Promise<void> = Promise.resolve();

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
    this.queue = this.queue.then(() => this.generate(item, context)).catch(() => {
      item.audioStatus = 'error';
      this.lastError = 'Le narrateur local a rencontré une erreur.';
      this.onUpdate();
    });
  }

  private async generate(item: NarrativeItem, context: NarratorContext): Promise<void> {
    const config = { ...this.getConfig() };
    if (!config.apiKey) {
      item.audioStatus = 'disabled';
      this.onUpdate();
      return;
    }

    let llmWarning: string | null = null;
    try {
      const rewritten = await this.rewrite(item.text, context, config);
      if (rewritten && rewritten !== item.text) {
        item.text = rewritten;
        this.onUpdate();
      }
    } catch {
      llmWarning = 'Mistral LLM est indisponible ; le texte local est conservé.';
      this.lastError = llmWarning;
    }

    try {
      const audio = await this.synthesize(item.text, config);
      item.audioFile = this.storage.saveAudio(item.id, audio);
      item.audioStatus = 'ready';
      this.lastError = llmWarning;
    } catch {
      item.audioStatus = 'error';
      this.lastError = 'Mistral TTS est indisponible ; la voix navigateur peut prendre le relais.';
    }
    this.onUpdate();
  }

  private async rewrite(fallback: string, context: NarratorContext, config: AppConfig): Promise<string> {
    const response = await this.fetchImpl('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0.65,
        max_tokens: 180,
        messages: [
          {
            role: 'system',
            content: [
              'Tu es le narrateur français d’une partie de Loup-Garou à Thiercelieux.',
              'Écris 2 phrases atmosphériques, sobres et naturellement parlées, sans markdown ni émoji.',
              'Utilise uniquement les faits fournis. N’invente aucun événement, vote, mort ou rôle.',
              'Ne révèle jamais une information secrète et ne donne jamais de conseil stratégique.',
              'Conserve tous les noms et résultats factuels présents dans le texte de secours.',
            ].join(' '),
          },
          {
            role: 'user',
            content: `Texte de secours à reformuler sans changer le sens :\n${fallback}\n\nFaits publics autorisés :\n${JSON.stringify(context)}`,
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
    const cleaned = text.replace(/[*_#>`]/g, '').replace(/\s+/g, ' ').trim().replace(/^["«\s]+|["»\s]+$/g, '');
    if (cleaned.length < 12 || cleaned.length > 600) return fallback;
    const allowedFacts = `${fallback} ${JSON.stringify(context)}`.toLocaleLowerCase('fr');
    const normalized = cleaned.toLocaleLowerCase('fr');
    const introducesRole = Object.values(ROLES).some((role) => {
      const name = role.name.toLocaleLowerCase('fr');
      return normalized.includes(name) && !allowedFacts.includes(name);
    });
    return introducesRole ? fallback : cleaned;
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
