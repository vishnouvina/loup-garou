import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { GameEngine, GameError } from './engine.js';
import { MistralNarrator } from './narrator.js';
import { roleList } from './roles.js';
import { serializeForClient, serializePublic } from './serialize.js';
import { createPin, ValidationError, validateName, validatePhoto, validatePin } from './security.js';
import { LocalStorage, type AppConfig } from './storage.js';
import type { Client, GameState, Narrator, NightAction, RoleId } from './types.js';
import { ROLE_IDS } from './types.js';

export interface GameServerOptions {
  dataDir?: string;
  publicDir?: string;
  publicUrl?: string;
  random?: () => number;
  heartbeatIntervalMs?: number;
  narratorFactory?: (onUpdate: () => void) => Narrator;
}

type AsyncRoute = (req: Request, res: Response) => unknown | Promise<unknown>;
type AuthenticatedRequest = Request & { client?: Client };

export class GameServer {
  readonly app = express();
  readonly httpServer: Server;
  readonly webSocketServer: WebSocketServer;
  readonly storage: LocalStorage;
  readonly engine: GameEngine;
  readonly narrator: Narrator;
  readonly config: AppConfig;
  private readonly options: GameServerOptions;
  private readonly connections = new Map<string, number>();
  private mutationQueue: Promise<void> = Promise.resolve();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private qrCache: { joinUrl: string; dataUrl: string } | null = null;
  private sessionAttempts = new Map<string, { count: number; resetAt: number }>();
  private port = 3000;

  constructor(options: GameServerOptions = {}) {
    this.options = options;
    const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data');
    this.storage = new LocalStorage(dataDir);
    const storedConfig = this.storage.loadConfig();
    this.config = {
      apiKey: process.env.MISTRAL_API_KEY ?? storedConfig.apiKey,
      llmModel: process.env.MISTRAL_LLM_MODEL ?? storedConfig.llmModel,
      ttsModel: process.env.MISTRAL_TTS_MODEL ?? storedConfig.ttsModel,
      ttsVoiceId: process.env.MISTRAL_TTS_VOICE_ID ?? storedConfig.ttsVoiceId,
    };
    this.httpServer = createServer(this.app);
    this.webSocketServer = new WebSocketServer({ noServer: true });
    this.narrator = options.narratorFactory?.(() => this.changed())
      ?? new MistralNarrator(() => this.config, this.storage, () => this.changed());
    const restoredState = this.storage.loadState();
    restoredState.clients = restoredState.clients.filter((client) => client.playerId || client.connected);
    for (const client of restoredState.clients) client.connected = false;
    for (const item of restoredState.narrative) {
      if (item.audioStatus === 'pending') item.audioStatus = 'error';
    }
    this.engine = new GameEngine(
      restoredState,
      {
        onChange: () => this.changed(),
        onNarrative: (item, context) => this.narrator.process(item, context),
      },
      options.random,
    );
    this.registerMiddleware();
    this.registerRoutes();
    this.registerWebSockets();
  }

  get state(): GameState {
    return this.engine.state;
  }

  get portNumber(): number {
    return this.port;
  }

  get lanUrl(): string {
    const configured = this.options.publicUrl ?? process.env.PUBLIC_URL;
    if (configured) return configured.replace(/\/$/, '');
    return `http://${lanAddress()}:${this.port}`;
  }

  async listen(port = 3000, host = '127.0.0.1'): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(port, host, () => {
        this.httpServer.off('error', reject);
        const address = this.httpServer.address();
        this.port = typeof address === 'object' && address ? address.port : port;
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.webSocketServer.clients) client.terminate();
    await new Promise<void>((resolve) => this.webSocketServer.close(() => resolve()));
    if (this.httpServer.listening) {
      await new Promise<void>((resolve, reject) => this.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }

  private changed(): void {
    try {
      this.storage.saveState(this.state);
    } catch {
      console.error('Impossible de persister la partie locale.');
    }
    this.broadcast();
  }

  private broadcast(): void {
    for (const socket of this.webSocketServer.clients) {
      const clientId = (socket as WebSocket & { clientId?: string }).clientId;
      const client = this.state.clients.find((candidate) => candidate.id === clientId);
      if (client && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(serializeForClient(this.state, client, this.engine)));
      }
    }
  }

  private closeClientSockets(clientId: string): void {
    for (const socket of this.webSocketServer.clients) {
      if ((socket as WebSocket & { clientId?: string }).clientId === clientId) socket.terminate();
    }
  }

  private mutate<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(operation, operation);
    this.mutationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private registerMiddleware(): void {
    this.app.disable('x-powered-by');
    this.app.use((_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'");
      next();
    });
    this.app.use(express.json({ limit: '4mb' }));
  }

  private registerRoutes(): void {
    const route = (handler: AsyncRoute) => (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(handler(req, res)).catch(next);
    };
    const authenticateClient = (req: Request, res: Response, allowQueryToken: boolean): boolean => {
      const authorization = req.header('authorization') ?? '';
      const queryToken = allowQueryToken && typeof req.query.token === 'string' ? req.query.token : '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : queryToken;
      const client = this.state.clients.find((candidate) => candidate.token === token);
      if (!client) {
        res.status(401).json({ error: 'Session invalide. Scannez à nouveau le QR code.' });
        return false;
      }
      (req as AuthenticatedRequest).client = client;
      return true;
    };
    const requireClient = (req: Request, res: Response, next: NextFunction) => {
      if (authenticateClient(req, res, false)) next();
    };
    const requirePhotoClient = (req: Request, res: Response, next: NextFunction) => {
      if (authenticateClient(req, res, true)) next();
    };
    const requireMaster = (req: Request, res: Response, next: NextFunction) => {
      const client = (req as AuthenticatedRequest).client;
      if (!client || this.state.masterClientId !== client.id) {
        res.status(403).json({ error: 'Seul l’écran maître peut effectuer cette action.' });
        return;
      }
      next();
    };
    const requireLoopback = (req: Request, res: Response, next: NextFunction) => {
      if (!isLoopback(req) || !hasLocalHostHeader(req) || (req.method !== 'GET' && req.header('x-loup-garou-host') !== '1')) {
        res.status(403).json({ error: 'Cette console est réservée au Mac qui héberge la partie.' });
        return;
      }
      next();
    };
    const clientOf = (req: Request): Client => {
      const client = (req as AuthenticatedRequest).client;
      if (!client) throw new GameError('Session invalide.', 401);
      return client;
    };
    const actorFor = (req: Request): string => {
      const client = clientOf(req);
      const requested = req.body?.playerId;
      if (this.state.masterClientId === client.id && this.state.settings.sharedScreenMode && typeof requested === 'string') {
        return requested;
      }
      if (client.playerId) return client.playerId;
      throw new GameError('Associez cet écran à un profil joueur.', 403);
    };
    const sendState = (res: Response, client: Client) => {
      res.json(serializeForClient(this.state, client, this.engine));
    };

    this.app.get('/api/roles', (_req, res) => res.json({ roles: roleList() }));

    this.app.post('/api/session', route(async (req, res) => {
      const key = req.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const current = this.sessionAttempts.get(key);
      const attempt = current && current.resetAt > now ? current : { count: 0, resetAt: now + 60_000 };
      if (attempt.count >= 30) throw new GameError('Trop de tentatives de jointure. Réessayez dans une minute.', 429);
      attempt.count += 1;
      this.sessionAttempts.set(key, attempt);
      const roomCode = typeof req.body?.roomCode === 'string' ? req.body.roomCode.trim().toUpperCase() : '';
      if (roomCode !== this.state.roomCode) throw new GameError('Code de salon incorrect.', 403);
      const name = validateName(req.body?.name, "Le nom de l’écran");
      const client = await this.mutate(() => this.engine.addClient(name));
      res.status(201).json({ token: client.token, clientId: client.id, state: serializeForClient(this.state, client, this.engine) });
    }));

    this.app.delete('/api/session', requireClient, route(async (req, res) => {
      const client = clientOf(req);
      const targetId = req.body?.clientId === undefined ? client.id : req.body?.clientId;
      if (typeof targetId !== 'string') throw new GameError('Écran invalide.', 400);
      if (targetId !== client.id && this.state.masterClientId !== client.id) {
        throw new GameError('Seul l’écran maître peut supprimer un autre écran.', 403);
      }
      await this.mutate(() => this.engine.removeClient(targetId));
      res.status(204).end();
      this.closeClientSockets(targetId);
    }));

    this.app.get('/api/state', requireClient, route(async (req, res) => sendState(res, clientOf(req))));
    this.app.patch('/api/session', requireClient, route(async (req, res) => {
      const client = clientOf(req);
      const name = validateName(req.body?.name, "Le nom de l’écran");
      await this.mutate(() => this.engine.setClientName(client.id, name));
      sendState(res, client);
    }));

    this.app.post('/api/players', requireClient, route(async (req, res) => {
      const name = validateName(req.body?.name, 'Le nom du joueur');
      const photo = validatePhoto(req.body?.photo);
      const pin = req.body?.pin === undefined ? createPin() : validatePin(req.body.pin);
      const player = await this.mutate(async () => {
        const player = await this.engine.addPlayer(name, null, pin);
        let photoFile: string | null = null;
        try {
          if (photo) {
            photoFile = this.storage.savePhoto(player.id, photo);
            this.engine.setPlayerPhoto(player.id, photoFile);
          }
          return player;
        } catch (error) {
          if (photoFile) this.storage.deletePhoto(photoFile);
          this.engine.removePlayer(player.id);
          throw error;
        }
      });
      res.status(201).json({ playerId: player.id, name: player.name, pin });
    }));
    this.app.delete('/api/players/:id', requireClient, route(async (req, res) => {
      const player = this.state.players.find((candidate) => candidate.id === req.params.id);
      const photoFile = player?.photo && !player.photo.startsWith('data:') ? player.photo : null;
      await this.mutate(() => this.engine.removePlayer(req.params.id as string));
      if (photoFile) this.storage.deletePhoto(photoFile);
      res.status(204).end();
    }));
    this.app.get('/api/players/:id/photo', requirePhotoClient, route(async (req, res) => {
      const player = this.state.players.find((candidate) => candidate.id === req.params.id);
      if (!player?.photo || player.photo.startsWith('data:')) throw new GameError('Photo introuvable.', 404);
      let photo: { content: Buffer; contentType: string };
      try {
        photo = this.storage.readPhoto(player.id, player.photo);
      } catch {
        throw new GameError('Photo introuvable.', 404);
      }
      const etag = `"${player.photo}"`;
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('ETag', etag);
      if (req.header('if-none-match') === etag) {
        res.status(304).end();
        return;
      }
      res.type(photo.contentType).send(photo.content);
    }));
    this.app.post('/api/players/:id/claim', requireClient, route(async (req, res) => {
      const client = clientOf(req);
      const pin = validatePin(req.body?.pin);
      await this.mutate(() => this.engine.claimPlayer(client.id, req.params.id as string, pin));
      sendState(res, client);
    }));
    this.app.post('/api/players/:id/unclaim', requireClient, route(async (req, res) => {
      const client = clientOf(req);
      if (client.playerId !== req.params.id) throw new GameError('Ce profil n’est pas associé à cet écran.', 403);
      await this.mutate(() => this.engine.unclaimPlayer(client.id));
      sendState(res, client);
    }));
    this.app.post('/api/players/:id/reset-pin', requireClient, requireMaster, route(async (req, res) => {
      const pin = createPin();
      await this.mutate(() => this.engine.resetPin(req.params.id as string, pin));
      res.json({ pin });
    }));

    this.app.put('/api/lobby/expected-players', requireClient, route(async (req, res) => {
      await this.mutate(() => this.engine.setExpectedPlayers(Number(req.body?.count)));
      res.status(204).end();
    }));
    this.app.put('/api/lobby/roles/:roleId', requireClient, route(async (req, res) => {
      const roleId = req.params.roleId as RoleId;
      if (!ROLE_IDS.includes(roleId)) throw new GameError('Rôle inconnu.', 404);
      await this.mutate(() => this.engine.setRoleCount(roleId, Number(req.body?.count)));
      res.status(204).end();
    }));
    this.app.put('/api/lobby/settings', requireClient, route(async (req, res) => {
      const settings: Partial<GameState['settings']> = {};
      if (typeof req.body?.revealRoleOnDeath === 'boolean') settings.revealRoleOnDeath = req.body.revealRoleOnDeath;
      if (typeof req.body?.sharedScreenMode === 'boolean') settings.sharedScreenMode = req.body.sharedScreenMode;
      await this.mutate(() => this.engine.setSettings(settings));
      res.status(204).end();
    }));

    this.app.post('/api/master/claim', requireClient, route(async (req, res) => {
      const client = clientOf(req);
      if (this.state.phase !== 'lobby') throw new GameError('Le maître se transfère via la console Mac pendant la partie.', 409);
      if (this.state.masterClientId && this.state.masterClientId !== client.id) {
        throw new GameError('Un écran maître est déjà désigné.', 409);
      }
      await this.mutate(() => this.engine.setMaster(client.id));
      sendState(res, client);
    }));
    this.app.post('/api/master/transfer', requireClient, requireMaster, route(async (req, res) => {
      const targetId = req.body?.clientId;
      if (typeof targetId !== 'string') throw new GameError('Choisissez un écran destinataire.', 400);
      await this.mutate(() => this.engine.setMaster(targetId));
      res.status(204).end();
    }));
    this.app.post('/api/master/start', requireClient, requireMaster, route(async (_req, res) => {
      await this.mutate(() => this.engine.startGame());
      res.status(204).end();
    }));
    this.app.post('/api/master/advance', requireClient, requireMaster, route(async (_req, res) => {
      await this.mutate(() => this.engine.masterAdvance());
      res.status(204).end();
    }));
    this.app.post('/api/master/restart', requireClient, requireMaster, route(async (_req, res) => {
      await this.mutate(() => this.engine.restart());
      res.status(204).end();
    }));
    this.app.post('/api/master/village-tie-skip', requireClient, requireMaster, route(async (_req, res) => {
      await this.mutate(() => this.engine.masterSkipVillageTie());
      res.status(204).end();
    }));
    this.app.post('/api/master/global-vote', requireClient, requireMaster, route(async (req, res) => {
      const targetId = req.body?.targetId;
      if (targetId !== null && typeof targetId !== 'string') throw new GameError('Choisissez un joueur vivant ou personne.', 400);
      await this.mutate(() => this.engine.masterGlobalVote(targetId));
      res.status(204).end();
    }));
    this.app.post('/api/master/wolf-tie', requireClient, requireMaster, route(async (req, res) => {
      if (typeof req.body?.targetId !== 'string') throw new GameError('Cible invalide.');
      await this.mutate(() => this.engine.resolveWolfTie(req.body.targetId));
      res.status(204).end();
    }));

    this.app.post('/api/actions/night', requireClient, route(async (req, res) => {
      const playerId = actorFor(req);
      const action = req.body?.action as NightAction;
      if (!action || typeof action !== 'object' || typeof action.type !== 'string') throw new GameError('Action invalide.');
      await this.mutate(() => this.engine.submitNightAction(playerId, action));
      res.status(204).end();
    }));
    this.app.post('/api/actions/mayor', requireClient, route(async (req, res) => {
      const playerId = actorFor(req);
      if (typeof req.body?.targetId !== 'string') throw new GameError('Vote de maire invalide.');
      await this.mutate(() => this.engine.submitMayorVote(playerId, req.body.targetId));
      res.status(204).end();
    }));
    this.app.post('/api/actions/village-tie', requireClient, route(async (req, res) => {
      const playerId = actorFor(req);
      if (typeof req.body?.targetId !== 'string') throw new GameError('Choix de départage invalide.');
      await this.mutate(() => this.engine.submitVillageTieBreak(playerId, req.body.targetId));
      res.status(204).end();
    }));
    this.app.post('/api/actions/vote', requireClient, route(async (req, res) => {
      const playerId = actorFor(req);
      if (typeof req.body?.targetId !== 'string') throw new GameError('Vote invalide.');
      await this.mutate(() => this.engine.submitVote(playerId, req.body.targetId));
      res.status(204).end();
    }));
    this.app.post('/api/actions/hunter', requireClient, route(async (req, res) => {
      const playerId = actorFor(req);
      if (req.body?.targetId !== null && typeof req.body?.targetId !== 'string') throw new GameError('Cible invalide.');
      await this.mutate(() => this.engine.submitHunterTarget(playerId, req.body.targetId ?? null));
      res.status(204).end();
    }));

    this.app.get('/api/narration/:id/audio', requireClient, requireMaster, route(async (req, res) => {
      const item = this.state.narrative.find((candidate) => candidate.id === req.params.id);
      if (!item?.audioFile || item.audioStatus === 'stale' || (!this.state.settings.revealRoleOnDeath && item.phase === 'hunter')) {
        throw new GameError('Audio introuvable.', 404);
      }
      const audio = this.storage.readAudio(item.audioFile);
      res.setHeader('Cache-Control', 'private, no-cache');
      res.type('audio/mpeg').send(audio);
    }));
    this.app.post('/api/narration/:id/played', requireClient, requireMaster, route(async (req, res) => {
      const client = clientOf(req);
      await this.mutate(() => this.engine.markNarrationPlayed(req.params.id as string, client.id));
      res.status(204).end();
    }));

    this.app.get('/host', requireLoopback, (_req, res) => {
      res.sendFile(path.join(this.options.publicDir ?? path.resolve(process.cwd(), 'public'), 'host.html'));
    });
    this.app.get('/api/host/status', requireLoopback, route(async (_req, res) => {
      const joinUrl = `${this.lanUrl}/?room=${this.state.roomCode}`;
      let qrDataUrl = this.qrCache?.joinUrl === joinUrl ? this.qrCache.dataUrl : null;
      if (!qrDataUrl) {
        qrDataUrl = await QRCode.toDataURL(joinUrl, {
          width: 512,
          margin: 2,
          color: { dark: '#14251f', light: '#f3eedf' },
        });
        this.qrCache = { joinUrl, dataUrl: qrDataUrl };
      }
      const publicState = serializePublic(this.state);
      res.json({
        joinUrl,
        qrDataUrl,
        roomCode: this.state.roomCode,
        phase: publicState.phase,
        revision: this.state.revision,
        clients: publicState.clients,
        players: publicState.players.length,
        deckSize: publicState.deckSize,
        masterClientId: this.state.masterClientId,
        hasApiKey: Boolean(this.config.apiKey),
        llmModel: this.config.llmModel,
        ttsModel: this.config.ttsModel,
        ttsVoiceId: this.config.ttsVoiceId,
        narratorError: this.narrator.status.lastError,
        recoveryWarning: this.storage.recoveryWarning,
      });
    }));
    this.app.post('/api/host/settings', requireLoopback, route(async (req, res) => {
      const nextConfig = { ...this.config };
      if (typeof req.body?.apiKey === 'string') {
        if (req.body.apiKey.length > 200 || /[\u0000-\u001f]/.test(req.body.apiKey)) throw new GameError('Clé API invalide.');
        nextConfig.apiKey = req.body.apiKey.trim();
      }
      for (const key of ['llmModel', 'ttsModel', 'ttsVoiceId'] as const) {
        const value = req.body?.[key];
        if (value !== undefined) {
          if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(value)) throw new GameError('Paramètre Mistral invalide.');
          nextConfig[key] = value;
        }
      }
      this.storage.saveConfig(nextConfig);
      Object.assign(this.config, nextConfig);
      res.json({ hasApiKey: Boolean(this.config.apiKey), llmModel: this.config.llmModel, ttsModel: this.config.ttsModel, ttsVoiceId: this.config.ttsVoiceId });
    }));
    this.app.post('/api/host/master', requireLoopback, route(async (req, res) => {
      const clientId = req.body?.clientId === null ? null : req.body?.clientId;
      if (clientId !== null && typeof clientId !== 'string') throw new GameError('Écran invalide.');
      await this.mutate(() => this.engine.setMaster(clientId));
      res.status(204).end();
    }));
    this.app.delete('/api/host/session', requireLoopback, route(async (req, res) => {
      const clientId = req.body?.clientId;
      if (typeof clientId !== 'string') throw new GameError('Écran invalide.', 400);
      await this.mutate(() => this.engine.removeClient(clientId));
      res.status(204).end();
      this.closeClientSockets(clientId);
    }));
    this.app.post('/api/host/restart', requireLoopback, route(async (_req, res) => {
      await this.mutate(() => this.engine.restart());
      res.status(204).end();
    }));

    this.app.use('/api', (_req, res) => res.status(404).json({ error: 'Route API introuvable.' }));
    this.app.use(express.static(this.options.publicDir ?? path.resolve(process.cwd(), 'public'), { index: 'index.html' }));
    this.app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (error instanceof GameError || error instanceof ValidationError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      if (error instanceof SyntaxError) {
        res.status(400).json({ error: 'JSON invalide.' });
        return;
      }
      console.error('Erreur serveur:', error instanceof Error ? error.message : 'erreur inconnue');
      res.status(500).json({ error: 'Erreur interne du serveur local.' });
    });
  }

  private registerWebSockets(): void {
    this.httpServer.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const token = url.searchParams.get('token') ?? '';
      const client = this.state.clients.find((candidate) => candidate.token === token);
      if (!client) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      this.webSocketServer.handleUpgrade(req, socket, head, (webSocket) => {
        this.webSocketServer.emit('connection', webSocket, req, client);
      });
    });

    this.webSocketServer.on('connection', (socket: WebSocket, _req: Request, client: Client) => {
      const authenticated = socket as WebSocket & { clientId?: string; isAlive?: boolean };
      authenticated.clientId = client.id;
      authenticated.isAlive = true;
      this.connections.set(client.id, (this.connections.get(client.id) ?? 0) + 1);
      if (!client.connected) this.engine.setClientConnected(client.id, true);
      socket.send(JSON.stringify(serializeForClient(this.state, client, this.engine)));
      socket.on('pong', () => {
        authenticated.isAlive = true;
        client.lastSeen = new Date().toISOString();
      });
      socket.on('message', () => {
        authenticated.isAlive = true;
        client.lastSeen = new Date().toISOString();
      });
      socket.on('close', () => {
        const remaining = (this.connections.get(client.id) ?? 1) - 1;
        if (remaining <= 0) {
          this.connections.delete(client.id);
          if (this.state.clients.some((candidate) => candidate.id === client.id)) {
            this.engine.setClientConnected(client.id, false);
          }
        } else {
          this.connections.set(client.id, remaining);
        }
      });
      socket.on('error', () => undefined);
    });
    this.heartbeatTimer = setInterval(() => {
      for (const socket of this.webSocketServer.clients) {
        const authenticated = socket as WebSocket & { isAlive?: boolean };
        if (authenticated.isAlive === false) {
          socket.terminate();
          continue;
        }
        authenticated.isAlive = false;
        socket.ping();
      }
    }, this.options.heartbeatIntervalMs ?? 30_000);
    this.heartbeatTimer.unref();
  }
}

function isLoopback(req: Request): boolean {
  const address = req.socket.remoteAddress ?? '';
  return address === '::1' || address === '127.0.0.1' || address === '::ffff:127.0.0.1';
}

function hasLocalHostHeader(req: Request): boolean {
  const header = req.header('host') ?? '';
  const hostname = (header.startsWith('[')
    ? header.slice(1, header.indexOf(']'))
    : header.split(':')[0] ?? '').toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function lanAddress(): string {
  const interfaces = networkInterfaces();
  const preferred = ['en0', 'en1', 'wlan0', 'eth0'];
  for (const name of [...preferred, ...Object.keys(interfaces)]) {
    for (const address of interfaces[name] ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  return '127.0.0.1';
}
