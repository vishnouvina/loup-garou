import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

interface ApiOptions {
  method?: string;
  body?: unknown;
}

interface FrontendHarness {
  playerActionKey(key: string): string;
  runAction(key: string | null, operation: () => unknown): Promise<unknown>;
  sendNightAction(action: { type: string; targetId: string | null }): Promise<unknown>;
  setSharedProfile(playerId: string): void;
  setIndividualScreen(): void;
  setRender(render: () => void): void;
  setRun(run: (operation: () => unknown) => unknown): void;
  setApi(api: (route: string, options?: ApiOptions) => unknown): void;
  uiSignature(): string;
  busyKeys(): string[];
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function createHarness(): FrontendHarness {
  const source = readFileSync(path.resolve(process.cwd(), 'public/app.js'), 'utf8');
  const initOffset = source.lastIndexOf('\ninit();');
  assert.ok(initOffset >= 0);
  const instrumentation = `
globalThis.__frontend = {
  playerActionKey,
  runAction,
  sendNightAction,
  setSharedProfile(playerId) {
    S = { public: { settings: { sharedScreenMode: true } }, you: { isMaster: true } };
    activeProfileId = playerId;
  },
  setIndividualScreen() {
    S = { public: { settings: { sharedScreenMode: false } }, you: { isMaster: false } };
    activeProfileId = null;
  },
  setRender(value) { render = value; },
  setRun(value) { run = value; },
  setApi(value) { api = value; },
  uiSignature() { return signature(ui); },
  busyKeys() { return [...ui.busy]; },
};`;
  const main = { setAttribute() {} };
  const context = createContext({
    console,
    document: { getElementById: (id: string) => id === 'main' ? main : null },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  runInContext(`${source.slice(0, initOffset)}${instrumentation}`, context, { filename: 'public/app.js' });
  const harness = (context as unknown as { __frontend: FrontendHarness }).__frontend;
  harness.setRender(() => {});
  harness.setRun((operation) => operation());
  return harness;
}

test('les clés de joueur sont scopées par profil en mode passe-téléphone', () => {
  const harness = createHarness();
  harness.setIndividualScreen();
  assert.equal(harness.playerActionKey('vote'), 'vote');
  harness.setSharedProfile('player-a');
  assert.equal(harness.playerActionKey('vote'), 'vote.player-a');
  harness.setSharedProfile('player-b');
  assert.equal(harness.playerActionKey('vote'), 'vote.player-b');
});

test('deux profils partagent un écran sans bloquer ni perdre leurs actions nocturnes', async () => {
  const harness = createHarness();
  const requests: Array<{ playerId: string; pending: Deferred<null> }> = [];
  harness.setApi((_route, options) => {
    const body = options?.body as { playerId?: string };
    const pending = deferred<null>();
    requests.push({ playerId: body.playerId ?? '', pending });
    return pending.promise;
  });
  harness.setSharedProfile('player-a');
  const first = harness.sendNightAction({ type: 'wolf', targetId: 'target-a' });
  harness.setSharedProfile('player-b');
  const second = harness.sendNightAction({ type: 'wolf', targetId: 'target-b' });
  assert.equal(requests.length, 2);
  harness.setSharedProfile('player-a');
  const duplicate = await harness.sendNightAction({ type: 'wolf', targetId: 'target-c' });
  assert.equal(duplicate, null);
  assert.equal(requests.length, 2);
  for (const request of requests) request.pending.resolve(null);
  await Promise.all([first, second]);
  assert.deepEqual(requests.map((request) => request.playerId), ['player-a', 'player-b']);
  assert.equal(harness.busyKeys().length, 0);
});

test('le double-clic reste bloqué et busy change la signature de rendu', async () => {
  const harness = createHarness();
  harness.setIndividualScreen();
  const pending = deferred<string>();
  let calls = 0;
  const before = harness.uiSignature();
  const first = harness.runAction('join', () => {
    calls += 1;
    return pending.promise;
  });
  assert.notEqual(harness.uiSignature(), before);
  const duplicate = await harness.runAction('join', () => {
    calls += 1;
    return 'duplicate';
  });
  assert.equal(duplicate, null);
  assert.equal(calls, 1);
  pending.resolve('joined');
  assert.equal(await first, 'joined');
  assert.equal(harness.uiSignature(), before);
  assert.equal(harness.busyKeys().length, 0);
});
