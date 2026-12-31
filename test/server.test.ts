import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SilentNarrator } from '../src/narrator.js';
import { GameServer } from '../src/server.js';
import type { RoleId } from '../src/types.js';

async function harness() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-test-'));
  const server = new GameServer({
    dataDir,
    publicDir: path.resolve(process.cwd(), 'public'),
    narratorFactory: (onUpdate) => new SilentNarrator(onUpdate),
    random: () => 0.42,
  });
  await server.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.portNumber}`;
  return { dataDir, server, base };
}

async function api(base: string, route: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await fetch(`${base}${route}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(route.startsWith('/api/host') ? { 'X-Loup-Garou-Host': '1' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { status: response.status, data, text };
}

async function join(base: string, roomCode: string, name: string) {
  const result = await api(base, '/api/session', { method: 'POST', body: { roomCode, name } });
  assert.equal(result.status, 201, result.text);
  const data = result.data as { token: string; clientId: string };
  return data;
}

test('la console Mac protège la clé et les routes maître', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const roomCode = server.state.roomCode;
  const first = await join(base, roomCode, 'Téléphone A');
  const second = await join(base, roomCode, 'Téléphone B');
  const invalidRole = await api(base, '/api/lobby/roles/cupidon', { method: 'PUT', token: first.token, body: { count: 2 } });
  assert.equal(invalidRole.status, 400);
  const stackableRole = await api(base, '/api/lobby/roles/loup', { method: 'PUT', token: first.token, body: { count: 3 } });
  assert.equal(stackableRole.status, 204);

  const forbidden = await api(base, '/api/master/start', { method: 'POST', token: first.token });
  assert.equal(forbidden.status, 403);
  const claimed = await api(base, '/api/master/claim', { method: 'POST', token: first.token });
  assert.equal(claimed.status, 200);
  const missingTransfer = await api(base, '/api/master/transfer', { method: 'POST', token: first.token, body: {} });
  assert.equal(missingTransfer.status, 400);
  assert.equal(server.state.masterClientId, first.clientId);
  const secondClaim = await api(base, '/api/master/claim', { method: 'POST', token: second.token });
  assert.equal(secondClaim.status, 409);

  const fakeKey = 'test-key-not-a-real-secret';
  const saved = await api(base, '/api/host/settings', { method: 'POST', body: { apiKey: fakeKey } });
  assert.equal(saved.status, 200);
  assert.equal(saved.text.includes(fakeKey), false);
  const status = await api(base, '/api/host/status');
  assert.equal(status.status, 200);
  const hostStatus = status.data as { hasApiKey: boolean; players: number; deckSize: number };
  assert.equal(hostStatus.hasApiKey, true);
  assert.equal(hostStatus.players, server.state.players.length);
  assert.equal(hostStatus.deckSize, Object.values(server.state.roleCounts).reduce((sum, count) => sum + count, 0));
  assert.equal(status.text.includes(fakeKey), false);
  assert.match((status.data as { qrDataUrl: string }).qrDataUrl, /^data:image\/png;base64,/);
  const cachedStatus = await api(base, '/api/host/status');
  assert.equal((cachedStatus.data as { qrDataUrl: string }).qrDataUrl, (status.data as { qrDataUrl: string }).qrDataUrl);
  assert.equal(statSync(path.join(dataDir, 'config.json')).mode & 0o777, 0o600);
  const reboundStatus = await new Promise<number>((resolve, reject) => {
    const url = new URL(base);
    const request = httpRequest({
      hostname: url.hostname,
      port: url.port,
      path: '/api/host/status',
      headers: { Host: 'evil.example' },
    }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode ?? 0));
    });
    request.on('error', reject);
    request.end();
  });
  assert.equal(reboundStatus, 403);
  const csrf = await fetch(`${base}/api/host/restart`, { method: 'POST' });
  assert.equal(csrf.status, 403);

  const transferred = await api(base, '/api/host/master', { method: 'POST', body: { clientId: second.clientId } });
  assert.equal(transferred.status, 204);
  const oldMaster = await api(base, '/api/master/restart', { method: 'POST', token: first.token });
  assert.equal(oldMaster.status, 403);
});

test('les écrans peuvent être supprimés sans perdre le maître en partie', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const master = await join(base, server.state.roomCode, 'Maître');
  const other = await join(base, server.state.roomCode, 'Ancien écran');
  await api(base, '/api/master/claim', { method: 'POST', token: master.token });
  const deleted = await api(base, '/api/session', { method: 'DELETE', token: master.token, body: { clientId: other.clientId } });
  assert.equal(deleted.status, 204);
  assert.equal(server.state.clients.some((client) => client.id === other.clientId), false);
  server.state.phase = 'mayor';
  const selfDelete = await api(base, '/api/session', { method: 'DELETE', token: master.token, body: {} });
  assert.equal(selfDelete.status, 409);
  assert.equal(server.state.masterClientId, master.clientId);
  server.state.phase = 'lobby';
  const hostDelete = await api(base, '/api/host/session', { method: 'DELETE', body: { clientId: master.clientId } });
  assert.equal(hostDelete.status, 204);
  assert.equal(server.state.clients.length, 0);
});

test('les profils exigent le PIN et les secrets ne fuient pas dans les états', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const first = await join(base, server.state.roomCode, 'Écran A');
  const second = await join(base, server.state.roomCode, 'Écran B');
  const created = await api(base, '/api/players', {
    method: 'POST', token: first.token, body: { name: 'Alice', pin: '1234', photo: null },
  });
  assert.equal(created.status, 201);
  const playerId = (created.data as { playerId: string }).playerId;

  const wrong = await api(base, `/api/players/${playerId}/claim`, { method: 'POST', token: second.token, body: { pin: '9999' } });
  assert.equal(wrong.status, 403);
  const claimed = await api(base, `/api/players/${playerId}/claim`, { method: 'POST', token: second.token, body: { pin: '1234' } });
  assert.equal(claimed.status, 200);
  assert.equal((claimed.data as { you: { playerId: string } }).you.playerId, playerId);
  const duplicate = await api(base, `/api/players/${playerId}/claim`, { method: 'POST', token: first.token, body: { pin: '1234' } });
  assert.equal(duplicate.status, 409);
  const wrongUnclaim = await api(base, `/api/players/${playerId}/unclaim`, { method: 'POST', token: first.token });
  assert.equal(wrongUnclaim.status, 403);

  const queryOnlyState = await fetch(`${base}/api/state?token=${encodeURIComponent(first.token)}`);
  assert.equal(queryOnlyState.status, 401);
  const state = await api(base, '/api/state', { token: first.token });
  assert.equal(state.status, 200);
  assert.equal(state.text.includes('pinHash'), false);
  assert.equal(state.text.includes('pinSalt'), false);
  assert.equal(state.text.includes(first.token), false);
  assert.equal(state.text.includes(second.token), false);
});

test('les photos sont externalisées, authentifiées et cachées par ETag', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const client = await join(base, server.state.roomCode, 'Écran photo');
  const dataUrl = `data:image/png;base64,${Buffer.from('photo-test').toString('base64')}`;
  const created = await api(base, '/api/players', {
    method: 'POST', token: client.token, body: { name: 'Alice', pin: '1234', photo: dataUrl },
  });
  assert.equal(created.status, 201, created.text);
  const player = server.state.players[0];
  assert.ok(player?.photo && !player.photo.startsWith('data:'));
  const photoPath = path.join(server.storage.photoDir, player.photo);
  assert.equal(existsSync(photoPath), true);
  const state = await api(base, '/api/state', { token: client.token });
  assert.equal(state.text.includes('data:image'), false);
  const photoUrl = (state.data as { public: { players: Array<{ photo: string | null }> } }).public.players[0]?.photo;
  assert.equal(photoUrl, `/api/players/${player.id}/photo`);
  assert.equal((await fetch(`${base}${photoUrl}`)).status, 401);
  const authenticatedUrl = `${base}${photoUrl}?token=${encodeURIComponent(client.token)}`;
  const photo = await fetch(authenticatedUrl);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.match(photo.headers.get('cache-control') ?? '', /private, max-age=3600/);
  const etag = photo.headers.get('etag');
  assert.ok(etag);
  assert.equal(Buffer.from(await photo.arrayBuffer()).toString(), 'photo-test');
  const cached = await fetch(authenticatedUrl, { headers: { 'If-None-Match': etag } });
  assert.equal(cached.status, 304);
  const deleted = await api(base, `/api/players/${player.id}`, { method: 'DELETE', token: client.token });
  assert.equal(deleted.status, 204);
  assert.equal(existsSync(photoPath), false);
});

test('la création d’un profil avec photo reste atomique face au lancement de la partie', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const master = await join(base, server.state.roomCode, 'Maître');
  await api(base, '/api/master/claim', { method: 'POST', token: master.token });
  await api(base, '/api/lobby/expected-players', { method: 'PUT', token: master.token, body: { count: 6 } });
  const counts: Record<RoleId, number> = { chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0, salvateur: 0 };
  for (const [roleId, count] of Object.entries(counts)) {
    await api(base, `/api/lobby/roles/${roleId}`, { method: 'PUT', token: master.token, body: { count } });
  }
  await api(base, '/api/lobby/settings', { method: 'PUT', token: master.token, body: { sharedScreenMode: true } });
  for (let index = 0; index < 5; index += 1) {
    await api(base, '/api/players', { method: 'POST', token: master.token, body: { name: `Joueur ${index}`, pin: '1234', photo: null } });
  }

  const mutate = (server as unknown as { mutate<T>(operation: () => T | Promise<T>): Promise<T> }).mutate.bind(server);
  const originalSavePhoto = server.storage.savePhoto.bind(server.storage);
  let interleaved: Promise<unknown> | null = null;
  server.storage.savePhoto = (playerId, dataUrl) => {
    const filename = originalSavePhoto(playerId, dataUrl);
    interleaved = mutate(() => server.engine.startGame());
    return filename;
  };
  const photo = `data:image/png;base64,${Buffer.from('photo-race').toString('base64')}`;
  const created = await api(base, '/api/players', { method: 'POST', token: master.token, body: { name: 'Photo Race', pin: '1234', photo } });
  assert.equal(created.status, 201, created.text);
  if (interleaved) await interleaved;
  assert.equal(server.state.phase, 'mayor');
  assert.equal(server.state.players.length, 6);
  assert.equal(server.state.players.at(-1)?.name, 'Photo Race');
  assert.ok(server.state.players.at(-1)?.photo);
});

test('les entrées invalides renvoient des erreurs 400 explicites', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const invalidSession = await api(base, '/api/session', {
    method: 'POST', body: { roomCode: server.state.roomCode, name: 'x' },
  });
  assert.equal(invalidSession.status, 400);
  const client = await join(base, server.state.roomCode, 'Écran valide');
  const invalidName = await api(base, '/api/players', {
    method: 'POST', token: client.token, body: { name: 'x', pin: '1234', photo: null },
  });
  assert.equal(invalidName.status, 400);
  assert.match((invalidName.data as { error: string }).error, /2 et 24 caractères/);
  const invalidPin = await api(base, '/api/players', {
    method: 'POST', token: client.token, body: { name: 'Alice', pin: '12', photo: null },
  });
  assert.equal(invalidPin.status, 400);
  const invalidPhoto = await api(base, '/api/players', {
    method: 'POST', token: client.token, body: { name: 'Alice', pin: '1234', photo: 'not-an-image' },
  });
  assert.equal(invalidPhoto.status, 400);
});

test('les tentatives de jointure sont limitées par adresse', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await api(base, '/api/session', {
      method: 'POST', body: { roomCode: '----', name: `Écran ${attempt}` },
    });
    assert.equal(result.status, 403);
  }
  const blocked = await api(base, '/api/session', {
    method: 'POST', body: { roomCode: '----', name: 'Écran bloqué' },
  });
  assert.equal(blocked.status, 429);
});

test('le mode passe-téléphone permet une partie sans profil réclamé sans dévoiler les rôles', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const master = await join(base, server.state.roomCode, 'Téléphone unique');
  const spectator = await join(base, server.state.roomCode, 'Écran public');
  await api(base, '/api/master/claim', { method: 'POST', token: master.token });
  for (let index = 0; index < 6; index += 1) {
    const result = await api(base, '/api/players', {
      method: 'POST', token: master.token, body: { name: `Joueur ${index}`, pin: '1234', photo: null },
    });
    assert.equal(result.status, 201);
  }
  await api(base, '/api/lobby/expected-players', { method: 'PUT', token: master.token, body: { count: 6 } });
  const zeroCounts: Record<RoleId, number> = { chasseur: 0, cupidon: 0, loup: 1, petite_fille: 0, villageois: 5, sorciere: 0, voleur: 0, voyante: 0, salvateur: 0 };
  for (const [roleId, count] of Object.entries(zeroCounts)) {
    await api(base, `/api/lobby/roles/${roleId}`, { method: 'PUT', token: master.token, body: { count } });
  }
  await api(base, '/api/lobby/settings', { method: 'PUT', token: master.token, body: { sharedScreenMode: true } });
  const started = await api(base, '/api/master/start', { method: 'POST', token: master.token });
  assert.equal(started.status, 204, started.text);

  const masterState = await api(base, '/api/state', { token: master.token });
  const masterData = masterState.data as {
    you: { sharedPlayers: Array<{ role: unknown }> };
    public: { phase: string; night: unknown; mayorId: string | null; players: Array<{ id: string; revealedRole: unknown; isMayor: boolean }> };
  };
  assert.equal(masterData.you.sharedPlayers.length, 6);
  assert.ok(masterData.you.sharedPlayers.every((player) => player.role !== null));
  assert.ok(masterData.public.players.every((player) => player.revealedRole === null));
  assert.equal(masterData.public.phase, 'mayor');
  assert.equal(masterData.public.night, null);

  const candidate = masterData.public.players[0];
  const other = masterData.public.players[1];
  assert.ok(candidate && other);
  for (const player of masterData.public.players) {
    const targetId = player.id === candidate.id ? other.id : candidate.id;
    const vote = await api(base, '/api/actions/mayor', {
      method: 'POST', token: master.token, body: { playerId: player.id, targetId },
    });
    assert.equal(vote.status, 204, vote.text);
  }

  const spectatorState = await api(base, '/api/state', { token: spectator.token });
  const spectatorData = spectatorState.data as {
    you: { sharedPlayers: unknown[]; role: unknown };
    public: { phase: string; night: unknown; mayorId: string | null; players: Array<{ id: string; revealedRole: unknown; isMayor: boolean }> };
  };
  assert.equal(spectatorData.you.sharedPlayers.length, 0);
  assert.equal(spectatorData.you.role, null);
  assert.ok(spectatorData.public.players.every((player) => player.revealedRole === null));
  assert.equal(spectatorData.public.phase, 'night');
  assert.notEqual(spectatorData.public.night, null);
  assert.equal(spectatorData.public.mayorId, candidate.id);
  assert.equal(spectatorData.public.players.find((player) => player.id === candidate.id)?.isMayor, true);

  server.state.night = null;
  server.state.phase = 'vote';
  const invalidGlobal = await api(base, '/api/master/global-vote', { method: 'POST', token: master.token, body: {} });
  assert.equal(invalidGlobal.status, 400);
  const forbiddenGlobal = await api(base, '/api/master/global-vote', {
    method: 'POST', token: spectator.token, body: { targetId: candidate.id },
  });
  assert.equal(forbiddenGlobal.status, 403);
  const globalVote = await api(base, '/api/master/global-vote', {
    method: 'POST', token: master.token, body: { targetId: candidate.id },
  });
  assert.equal(globalVote.status, 204, globalVote.text);
  assert.equal(server.state.lastVoteResult?.global, true);
  assert.equal(server.state.lastVoteResult?.eliminatedId, candidate.id);
});

test('les anciens audios de vengeance secrète ne sont pas servis', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const master = await join(base, server.state.roomCode, 'Écran maître');
  await api(base, '/api/master/claim', { method: 'POST', token: master.token });
  const id = 'd'.repeat(32);
  server.storage.saveAudio(id, Buffer.from('test-audio'));
  server.state.settings.revealRoleOnDeath = false;
  server.state.narrative.push({
    id, day: 1, phase: 'hunter', text: 'Le Chasseur doit tirer.', createdAt: new Date().toISOString(),
    audioStatus: 'ready', audioFile: `${id}.mp3`, playedBy: [],
  });
  const hidden = await api(base, `/api/narration/${id}/audio`, { token: master.token });
  assert.equal(hidden.status, 404);
  server.state.settings.revealRoleOnDeath = true;
  const revealed = await api(base, `/api/narration/${id}/audio`, { token: master.token });
  assert.equal(revealed.status, 200);
  assert.equal(revealed.text, 'test-audio');
});

test('le serveur récupère une sauvegarde corrompue et alerte la console Mac', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-test-'));
  writeFileSync(path.join(dataDir, 'game.json'), '{casse', { mode: 0o600 });
  const server = new GameServer({ dataDir, narratorFactory: (onUpdate) => new SilentNarrator(onUpdate) });
  await server.listen(0, '127.0.0.1');
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const status = await api(`http://127.0.0.1:${server.portNumber}`, '/api/host/status');
  assert.equal(status.status, 200);
  const data = status.data as { phase: string; recoveryWarning: string };
  assert.equal(data.phase, 'lobby');
  assert.match(data.recoveryWarning, /game\.json\.corrupt/);
});

test('la partie et la configuration survivent à un redémarrage du serveur', async (t) => {
  const { dataDir, server, base } = await harness();
  const roomCode = server.state.roomCode;
  const client = await join(base, roomCode, 'Écran persistant');
  const ghost = await join(base, roomCode, 'Écran fantôme');
  server.state.clients.find((candidate) => candidate.id === ghost.clientId)!.connected = false;
  await api(base, '/api/players', { method: 'POST', token: client.token, body: { name: 'Alice', pin: '1234', photo: null } });
  await api(base, '/api/host/settings', { method: 'POST', body: { apiKey: 'temporary-test-key' } });
  await server.close();

  const restarted = new GameServer({ dataDir, narratorFactory: (onUpdate) => new SilentNarrator(onUpdate) });
  t.after(async () => { await restarted.close(); rmSync(dataDir, { recursive: true, force: true }); });
  assert.equal(restarted.state.roomCode, roomCode);
  assert.equal(restarted.state.players.length, 1);
  assert.equal(restarted.state.clients.some((candidate) => candidate.id === ghost.clientId), false);
  assert.equal(restarted.state.clients.some((candidate) => candidate.id === client.clientId), true);
  assert.ok(restarted.state.clients.every((client) => !client.connected));
  assert.equal(restarted.storage.loadConfig().apiKey, 'temporary-test-key');
});

test('les routes exposent la succession du maire et refusent un tir nul', async (t) => {
  const { dataDir, server, base } = await harness();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const master = await join(base, server.state.roomCode, 'Maître actions');
  await api(base, '/api/master/claim', { method: 'POST', token: master.token });
  const first = await api(base, '/api/players', {
    method: 'POST', token: master.token, body: { name: 'Ancien maire', pin: '1234', photo: null },
  });
  const second = await api(base, '/api/players', {
    method: 'POST', token: master.token, body: { name: 'Successeur', pin: '1234', photo: null },
  });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const firstId = (first.data as { playerId: string }).playerId;
  const secondId = (second.data as { playerId: string }).playerId;
  await api(base, '/api/lobby/settings', {
    method: 'PUT', token: master.token, body: { sharedScreenMode: true },
  });
  const previous = server.state.players.find((player) => player.id === firstId);
  assert.ok(previous);
  previous.alive = false;
  server.state.phase = 'succession';
  server.state.pendingMayorSuccessorId = firstId;
  server.state.successionReturn = 'night';

  const succession = await api(base, '/api/actions/mayor-succession', {
    method: 'POST', token: master.token, body: { playerId: firstId, targetId: secondId },
  });
  assert.equal(succession.status, 204, succession.text);
  assert.equal(server.state.mayorId, secondId);
  assert.equal(server.state.pendingMayorSuccessorId, null);
  assert.equal(server.state.phase, 'day');

  server.state.phase = 'hunter';
  server.state.pendingHunters = [secondId];
  const invalid = await api(base, '/api/actions/hunter', {
    method: 'POST', token: master.token, body: { playerId: secondId, targetId: null },
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual(server.state.pendingHunters, [secondId]);
});
