import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { SilentNarrator } from '../src/narrator.js';
import { GameServer } from '../src/server.js';
import type { ClientState } from '../src/types.js';

function nextState(socket: WebSocket, predicate: (state: ClientState) => boolean = () => true): Promise<ClientState> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('Message WebSocket attendu non reçu.'));
    }, 5000);
    const onMessage = (data: WebSocket.RawData) => {
      const state = JSON.parse(data.toString()) as ClientState;
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(state);
    };
    socket.on('message', onMessage);
  });
}

test('les pages et les WebSockets servent le bon état privé en boucle locale', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-ws-'));
  const server = new GameServer({
    dataDir,
    publicDir: path.resolve(process.cwd(), 'public'),
    narratorFactory: (onUpdate) => new SilentNarrator(onUpdate),
  });
  await server.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.portNumber}`;
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /Loup-Garou · Thiercelieux/);
  const host = await fetch(`${base}/host`);
  assert.equal(host.status, 200);
  assert.match(await host.text(), /Console Mac/);
  const hostScript = await fetch(`${base}/host.js`);
  assert.equal(hostScript.status, 200);

  const join = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode: server.state.roomCode, name: 'Écran WebSocket' }),
  });
  assert.equal(join.status, 201);
  const session = await join.json() as { token: string };
  const socket = new WebSocket(`ws://127.0.0.1:${server.portNumber}/ws?token=${encodeURIComponent(session.token)}`);
  sockets.push(socket);
  const initialPromise = nextState(socket);
  await once(socket, 'open');
  const initial = await initialPromise;
  assert.equal(initial.you.clientName, 'Écran WebSocket');
  assert.equal(initial.public.players.length, 0);

  const updatePromise = nextState(socket, (state) => state.public.players.length === 1);
  const created = await fetch(`${base}/api/players`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ name: 'Alice', pin: '1234', photo: null }),
  });
  assert.equal(created.status, 201);
  const update = await updatePromise;
  assert.equal(update.public.players[0]?.name, 'Alice');
  assert.equal(JSON.stringify(update).includes('pinHash'), false);
});

test('le heartbeat conserve les clients actifs et expire les sockets muets', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-heartbeat-'));
  const server = new GameServer({
    dataDir,
    heartbeatIntervalMs: 40,
    narratorFactory: (onUpdate) => new SilentNarrator(onUpdate),
  });
  await server.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.portNumber}`;
  const join = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode: server.state.roomCode, name: 'Téléphone mobile' }),
  });
  const session = await join.json() as { token: string; clientId: string };
  const socket = new WebSocket(`ws://127.0.0.1:${server.portNumber}/ws?token=${encodeURIComponent(session.token)}`);
  t.after(async () => {
    socket.terminate();
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  await once(socket, 'open');
  const client = server.state.clients.find((candidate) => candidate.id === session.clientId);
  assert.ok(client);
  assert.equal(client.connected, true);

  const pingTimer = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) socket.send('ping');
  }, 10);
  await new Promise((resolve) => setTimeout(resolve, 110));
  clearInterval(pingTimer);
  assert.equal(socket.readyState, WebSocket.OPEN);
  assert.equal(client.connected, true);

  const deadline = Date.now() + 2000;
  while (Number(socket.readyState) !== WebSocket.CLOSED && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(Number(socket.readyState), WebSocket.CLOSED);
  while (client.connected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(client.connected, false);
  const state = await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${session.token}` } });
  const body = await state.json() as ClientState;
  assert.equal(typeof body.public.clients[0]?.lastSeen, 'string');
});
