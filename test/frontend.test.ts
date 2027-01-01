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
  runSequential(key: string, operation: () => unknown): Promise<unknown>;
  sendNightAction(action: { type: string; targetId: string | null }): Promise<unknown>;
  setSharedProfile(playerId: string): void;
  setIndividualScreen(): void;
  setRender(render: () => void): void;
  setRun(run: (operation: () => unknown) => unknown): void;
  setApi(api: (route: string, options?: ApiOptions) => unknown): void;
  uiSignature(): string;
  busyKeys(): string[];
  captureFocus(): unknown;
  restoreFocus(focus: unknown): void;
  setActiveElement(element: unknown): void;
  setMainElements(elements: unknown[]): void;
  createElement(tagName: string): FakeElement;
  createStepper(value: number, min: number, max: number, onChange: (value: number) => unknown, label: string, key: string): FakeElement;
  click(element: FakeElement): unknown;
  stepperValue(key: string, fallback: number): number;
  render(): void;
  mainChildCount(): number;
  applyState(state: unknown): void;
  setFormValue(key: string, value: string): void;
  formValue(key: string): unknown;
  twoStepButton(label: string, onConfirm: () => unknown, opts?: { key?: string }): FakeElement;
  renderNightPanel(): FakeElement;
  renderHunterPanel(): FakeElement;
  renderSuccessionPanel(): FakeElement;
  salvateurTarget(): string | null;
  confirmation(key: string): unknown;
  fireTimer(index: number): boolean;
  playAudioElement(url: string): Promise<boolean>;
  seedAudioState(): void;
  audioSnapshot(): { pauseCalls: number; cancelCalls: number; currentStop: boolean; unlocked: boolean; played: number };
  setStorage(key: string, value: string): void;
  storageKeys(): string[];
  resetSession(): void;
  sessionGeneration(): number;
  setSession(room: string, sessionToken: string): void;
  state(): unknown;
  queueSize(): number;
  showPinModal(pin: string, name: string): void;
  closeModal(): void;
  keydownListeners(): number;
  narrativeSignature(): string;
  scrollNarrative(top: number, atBottom: boolean): void;
  connectWs(): void;
  webSocketCount(): number;
  webSocketHandler(index: number, handler: 'onopen' | 'onerror'): () => void;
  connectionState(): string;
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

interface FakeElement {
  nodeType: number;
  tagName: string;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  children: FakeElement[];
  disabled: boolean;
  isConnected: boolean;
  textContent: string;
  className: string;
  value: string;
  style: { setProperty(name: string, value: string): void };
  listeners: Map<string, Array<(...args: unknown[]) => unknown>>;
  append(...nodes: unknown[]): void;
  replaceChildren(...nodes: unknown[]): void;
  addEventListener(type: string, listener: (...args: unknown[]) => unknown): void;
  removeEventListener(type: string, listener: (...args: unknown[]) => unknown): void;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): FakeElement[];
  contains(element: unknown): boolean;
  matches(selector: string): boolean;
  focus(): void;
  remove(): void;
}

function createHarness(realRender = true, manualTimers = false): FrontendHarness {
  const source = readFileSync(path.resolve(process.cwd(), 'public/app.js'), 'utf8');
  const instrumentation = `
globalThis.__frontend = {
  playerActionKey,
  runAction,
  runSequential,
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
  captureFocus,
  restoreFocus,
  setActiveElement(value) { document.activeElement = value; },
  setMainElements(value) { document.getElementById('main').replaceChildren(...value); },
  createElement(tagName) { return document.createElement(tagName); },
  createStepper(value, min, max, onChange, label, key) { return stepper(value, min, max, onChange, label, key); },
  click(element) {
    let result;
    for (const listener of element.listeners.get('click') || []) result = listener({ target: element });
    return result;
  },
  stepperValue(key, fallback) { return displayedStepperValue(key, fallback); },
  render: () => render(),
  mainChildCount() { return document.getElementById('main').children.length; },
  applyState: (value) => applyState(value),
  setFormValue(key, value) { ui.form[key] = value; },
  formValue(key) { return ui.form[key]; },
  twoStepButton: (label, onConfirm, opts) => twoStepButton(label, onConfirm, opts),
  renderNightPanel: () => renderNightPanel(),
  renderHunterPanel: () => renderHunterPanel(),
  renderSuccessionPanel: () => renderSuccessionPanel(),
  salvateurTarget() { return ui.salvateurTarget; },
  confirmation(key) { return ui.confirm[key]; },
  fireTimer(index) {
    const timer = timers[index];
    if (!timer || timer.cleared) return false;
    timer.callback();
    return true;
  },
  playAudioElement,
  seedAudioState() {
    audioState.unlocked = true;
    audioState.played.add('old-narration');
  },
  audioSnapshot() {
    return {
      pauseCalls: audioStats.pauseCalls,
      cancelCalls: audioStats.cancelCalls,
      currentStop: Boolean(audioState.currentStop),
      unlocked: audioState.unlocked,
      played: audioState.played.size,
    };
  },
  setStorage(key, value) { localStorage.setItem(key, value); },
  storageKeys() {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key) keys.push(key);
    }
    return keys;
  },
  resetSession,
  sessionGeneration() { return sessionGeneration; },
  setSession(room, sessionToken) { roomCode = room; token = sessionToken; },
  state() { return S; },
  queueSize() { return actionQueues.size; },
  showPinModal,
  closeModal() { if (activeModalClose) activeModalClose(); },
  keydownListeners() { return document.listenerCount('keydown'); },
  narrativeSignature() { return signature([ui, rolesMeta]); },
  scrollNarrative(top, atBottom) { narrativeScroll = top; narrativeAtBottom = atBottom; },
  connectWs,
  webSocketCount() { return webSockets.length; },
  webSocketHandler(index, handler) { return webSockets[index][handler]; },
  connectionState() { return connState; },
};`;
  let activeElement: FakeElement | null = null;
  const documentListeners = new Map<string, Set<(...args: unknown[]) => unknown>>();
  const makeElement = (tagName = 'div'): FakeElement => {
    const element: FakeElement = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      dataset: {},
      attributes: {},
      children: [],
      disabled: false,
      isConnected: true,
      textContent: '',
      className: '',
      value: '',
      style: { setProperty() {} },
      listeners: new Map(),
      append(...nodes: unknown[]) {
        for (const node of nodes) {
          if (node && typeof node === 'object' && 'nodeType' in node) this.children.push(node as FakeElement);
        }
      },
      replaceChildren(...nodes: unknown[]) {
        this.children = [];
        this.append(...nodes);
      },
      addEventListener(type, listener) {
        const listeners = this.listeners.get(type) ?? [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
      },
      removeEventListener(type, listener) {
        this.listeners.set(type, (this.listeners.get(type) ?? []).filter((candidate) => candidate !== listener));
      },
      setAttribute(name, value) {
        this.attributes[name] = value;
        if (name === 'aria-label') this.dataset.ariaLabel = value;
        if (name.startsWith('data-')) {
          const key = name.slice(5).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
          this.dataset[key] = value;
        }
      },
      getAttribute(name) {
        if (name === 'aria-label') return this.attributes[name] ?? this.dataset.ariaLabel ?? null;
        return this.attributes[name] ?? null;
      },
      querySelectorAll(selector) {
        const all = (node: FakeElement): FakeElement[] => [node, ...(node.children ?? []).flatMap(all)];
        const candidates = this.children.flatMap(all);
        if (selector === 'button') return candidates.filter((candidate) => candidate.tagName === 'BUTTON');
        if (selector === '[data-focus-key]') return candidates.filter((candidate) => candidate.dataset.focusKey);
        if (selector === '[data-model]') return candidates.filter((candidate) => candidate.dataset.model);
        if (selector === 'button, a[href], select') return candidates.filter((candidate) => ['BUTTON', 'A', 'SELECT'].includes(candidate.tagName));
        return [];
      },
      contains(candidate) {
        return candidate === this || this.children.some((child) => child.contains(candidate));
      },
      matches(selector) {
        return selector.split(',').some((part) => part.trim().toUpperCase() === this.tagName);
      },
      focus() { activeElement = this; document.activeElement = this; },
      remove() { this.isConnected = false; },
    };
    return element;
  };
  const main = makeElement('main');
  const modalRoot = makeElement('div');
  const document = {
    activeElement: null as FakeElement | null,
    getElementById(id: string) {
      if (id === 'main') return main;
      if (id === 'modal-root') return modalRoot;
      return null;
    },
    createElement(tagName: string) { return makeElement(tagName); },
    createTextNode(text: string) { return { nodeType: 3, textContent: text }; },
    addEventListener(type: string, listener: (...args: unknown[]) => unknown) {
      const listeners = documentListeners.get(type) ?? new Set();
      listeners.add(listener);
      documentListeners.set(type, listeners);
    },
    removeEventListener(type: string, listener: (...args: unknown[]) => unknown) {
      documentListeners.get(type)?.delete(listener);
    },
    listenerCount(type: string) { return documentListeners.get(type)?.size ?? 0; },
  };
  Object.defineProperty(document, 'activeElement', {
    get: () => activeElement,
    set: (value: FakeElement | null) => { activeElement = value; },
  });
  const localStorage = new Map<string, string>();
  const webSockets: Array<{
    onopen: () => void;
    onmessage: (event: { data: string }) => void;
    onclose: () => void;
    onerror: () => void;
    close: () => void;
    readyState: number;
  }> = [];
  class FakeWebSocket {
    static readonly OPEN = 1;
    readyState = 0;
    onopen: () => void = () => undefined;
    onmessage: (event: { data: string }) => void = () => undefined;
    onclose: () => void = () => undefined;
    onerror: () => void = () => undefined;
    constructor(_url: string) { webSockets.push(this); }
    close() { this.readyState = 3; }
  }
  const timers: Array<{ callback: () => void; cleared: boolean }> = [];
  const audioStats = { pauseCalls: 0, cancelCalls: 0 };
  const scheduleTimeout = (callback: () => void, delay?: number): number | NodeJS.Timeout => {
    if (!manualTimers) return setTimeout(callback, delay);
    timers.push({ callback, cleared: false });
    return timers.length;
  };
  const cancelTimeout = (id: number | NodeJS.Timeout | null | undefined) => {
    if (!manualTimers) {
      if (id !== null && id !== undefined) clearTimeout(id);
      return;
    }
    if (typeof id === 'number') {
      const timer = timers[id - 1];
      if (timer) timer.cleared = true;
    }
  };
  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(_url: string) {}
    play() { return new Promise<void>(() => {}); }
    pause() { audioStats.pauseCalls += 1; }
  }
  const context = createContext({
    console,
    document,
    localStorage: {
      get length() { return localStorage.size; },
      key: (index: number) => [...localStorage.keys()][index] ?? null,
      getItem: (key: string) => localStorage.get(key) ?? null,
      setItem: (key: string, value: string) => localStorage.set(key, value),
      removeItem: (key: string) => localStorage.delete(key),
    },
    timers,
    audioStats,
    setTimeout: scheduleTimeout,
    clearTimeout: cancelTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (callback: () => void) => { callback(); return 1; },
    cancelAnimationFrame: () => undefined,
    WebSocket: FakeWebSocket,
    webSockets,
    location: { protocol: 'http:', host: 'localhost', pathname: '/' },
    history: { replaceState: () => undefined },
    navigator: {},
    Audio: FakeAudio,
    window: {
      addEventListener: () => undefined,
      speechSynthesis: { cancel: () => { audioStats.cancelCalls += 1; } },
    },
  });
  runInContext(`${source}${instrumentation}`, context, { filename: 'public/app.js' });
  const harness = (context as unknown as { __frontend: FrontendHarness }).__frontend;
  if (!realRender) harness.setRender(() => {});
  return harness;
}

test('les clés de joueur sont scopées par profil en mode passe-téléphone', () => {
  const harness = createHarness(false);
  harness.setIndividualScreen();
  assert.equal(harness.playerActionKey('vote'), 'vote');
  harness.setSharedProfile('player-a');
  assert.equal(harness.playerActionKey('vote'), 'vote.player-a');
  harness.setSharedProfile('player-b');
  assert.equal(harness.playerActionKey('vote'), 'vote.player-b');
});

test('deux profils partagent un écran sans bloquer ni perdre leurs actions nocturnes', async () => {
  const harness = createHarness(false);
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
  const harness = createHarness(false);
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

test('le focus utilise une clé stable au lieu du premier bouton homonyme', () => {
  const harness = createHarness(false);
  const first = harness.createElement('button');
  const second = harness.createElement('button');
  first.dataset.focusKey = 'profile.first.reset-pin';
  second.dataset.focusKey = 'profile.second.reset-pin';
  let firstFocusCalls = 0;
  let secondFocusCalls = 0;
  first.focus = () => { firstFocusCalls += 1; };
  second.focus = () => { secondFocusCalls += 1; };
  harness.setMainElements([first, second]);
  harness.setActiveElement(second);
  const focus = harness.captureFocus();
  harness.setActiveElement(null);
  harness.restoreFocus(focus);
  assert.equal(firstFocusCalls, 0);
  assert.equal(secondFocusCalls, 1);
});

test('les réglages séquentiels conservent l’ordre des requêtes', async () => {
  const harness = createHarness(false);
  const first = deferred<null>();
  const calls: string[] = [];
  const firstRequest = harness.runSequential('setting.sharedScreenMode', () => {
    calls.push('first');
    return first.promise;
  });
  const secondRequest = harness.runSequential('setting.sharedScreenMode', () => {
    calls.push('second');
    return null;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['first']);
  first.resolve(null);
  await Promise.all([firstRequest, secondRequest]);
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(harness.queueSize(), 0);
});

test('une réponse d’une ancienne session est ignorée et les files sont purgées', async () => {
  const harness = createHarness(false);
  const pending = deferred<{ public: { marker: string }; you: { marker: string } }>();
  harness.setSession('ROOM', 'old-token');
  const generation = harness.sessionGeneration();
  const request = harness.runSequential('expectedPlayers', () => pending.promise);
  await new Promise((resolve) => setImmediate(resolve));
  harness.resetSession();
  assert.equal(harness.sessionGeneration(), generation + 1);
  assert.equal(harness.state(), null);
  assert.equal(harness.queueSize(), 0);
  pending.resolve({ public: { marker: 'stale' }, you: { marker: 'stale' } });
  assert.equal(await request, null);
  assert.equal(harness.state(), null);
});

test('le défilement de la chronique ne change pas la signature des autres cartes', () => {
  const harness = createHarness(false);
  const before = harness.narrativeSignature();
  harness.scrollNarrative(240, false);
  assert.equal(harness.narrativeSignature(), before);
});

test('une ancienne action ne débloque pas la nouvelle session', async () => {
  const harness = createHarness(false);
  const oldPending = deferred<string>();
  const newPending = deferred<string>();
  harness.setSession('OLD', 'old-token');
  const oldAction = harness.runAction('join', () => oldPending.promise);
  harness.resetSession();
  harness.setSession('NEW', 'new-token');
  const newAction = harness.runAction('join', () => newPending.promise);
  oldPending.resolve('old');
  await oldAction;
  assert.equal(harness.busyKeys().join(','), 'join');
  newPending.resolve('new');
  await newAction;
  assert.equal(harness.busyKeys().length, 0);
});

test('un ancien WebSocket ne change pas la connexion du nouveau', () => {
  const harness = createHarness(false);
  harness.setSession('ROOM', 'token');
  harness.connectWs();
  const oldOpen = harness.webSocketHandler(0, 'onopen');
  const oldError = harness.webSocketHandler(0, 'onerror');
  harness.connectWs();
  assert.equal(harness.webSocketCount(), 2);
  oldOpen();
  assert.equal(harness.connectionState(), 'idle');
  harness.webSocketHandler(1, 'onopen')();
  assert.equal(harness.connectionState(), 'online');
  oldError();
  assert.equal(harness.connectionState(), 'online');
});

test('rouvrir la modale n’empile pas les écouteurs clavier', () => {
  const harness = createHarness(false);
  harness.showPinModal('1234', 'Alice');
  assert.equal(harness.keydownListeners(), 1);
  harness.showPinModal('5678', 'Bob');
  assert.equal(harness.keydownListeners(), 1);
  harness.closeModal();
  assert.equal(harness.keydownListeners(), 0);
});

test('le harness peut exécuter le vrai rendu de la page de connexion', () => {
  const harness = createHarness(true);
  harness.render();
  assert.equal(harness.mainChildCount(), 1);
});

test('trois clics rapides sur un stepper envoient trois valeurs croissantes sans écraser le pending', async () => {
  const harness = createHarness(false);
  const sent: number[] = [];
  const control = harness.createStepper(6, 6, 18, (value) => {
    sent.push(value);
    return null;
  }, 'Joueurs', 'expectedPlayers');
  const plus = control.children[2];
  assert.ok(plus);
  const clicks = [harness.click(plus), harness.click(plus), harness.click(plus)];
  assert.equal(harness.stepperValue('expectedPlayers', 6), 9);
  harness.applyState({
    public: {
      phase: 'lobby', day: 0, night: null, revision: 1, expectedPlayers: 7, clients: [],
      settings: { sharedScreenMode: false },
    },
    you: { isMaster: false },
  });
  assert.equal(harness.stepperValue('expectedPlayers', 7), 9);
  await Promise.all(clicks);
  assert.deepEqual(sent, [7, 8, 9]);
  assert.equal(harness.stepperValue('expectedPlayers', 7), 9);
  harness.applyState({
    public: {
      phase: 'lobby', day: 0, night: null, revision: 2, expectedPlayers: 9, clients: [],
      settings: { sharedScreenMode: false },
    },
    you: { isMaster: false },
  });
  assert.equal(harness.stepperValue('expectedPlayers', 7), 7);
});

test('un clic après la réponse HTTP conserve la valeur optimiste en attendant le serveur', async () => {
  const harness = createHarness(false);
  const sent: number[] = [];
  const control = harness.createStepper(6, 6, 18, (value) => {
    sent.push(value);
    return null;
  }, 'Joueurs', 'expectedPlayers');
  const plus = control.children[2];
  assert.ok(plus);
  await harness.click(plus);
  assert.equal(harness.stepperValue('expectedPlayers', 6), 7);
  await harness.click(plus);
  assert.deepEqual(sent, [7, 8]);
  assert.equal(harness.stepperValue('expectedPlayers', 6), 8);
});

test('la sélection de transfert est validée dans applyState', () => {
  const harness = createHarness(false);
  harness.setFormValue('transferTo', 'écran-supprimé');
  harness.applyState({
    public: {
      phase: 'lobby', day: 0, night: null, clients: [],
      settings: { sharedScreenMode: false },
    },
    you: { isMaster: true },
  });
  assert.equal(harness.formValue('transferTo'), '');
});

test('la réinitialisation purge tous les tokens de salon sans supprimer les noms', () => {
  const harness = createHarness(false);
  harness.setStorage('lg.token.OLD', 'old-token');
  harness.setStorage('lg.token.CURRENT', 'current-token');
  harness.setStorage('lg.name.OLD', 'Ancien écran');
  harness.setSession('CURRENT', 'current-token');
  harness.resetSession();
  assert.deepEqual([...harness.storageKeys()].filter((key) => key.startsWith('lg.token.')), []);
  assert.deepEqual([...harness.storageKeys()], ['lg.name.OLD']);
});

test('le bouton de confirmation ne porte pas de région live interactive', () => {
  const harness = createHarness(false);
  const button = harness.twoStepButton('Supprimer', () => null, { key: 'delete-profile' });
  assert.equal(button.getAttribute('aria-live'), null);
});

test('le Salvateur exclut la cible précédente et peut se protéger dans l’interface', async () => {
  const harness = createHarness(false);
  const players = [
    { id: 'alice', name: 'Alice', alive: true, photo: null },
    { id: 'bob', name: 'Bob', alive: true, photo: null },
    { id: 'chino', name: 'Chino', alive: true, photo: null },
    { id: 'salvateur', name: 'Sauveur', alive: true, photo: null },
  ];
  harness.applyState({
    public: {
      phase: 'night', day: 2, night: { number: 2, step: 'salvateur' }, revision: 2,
      players, clients: [], settings: { sharedScreenMode: false },
    },
    you: {
      playerId: 'salvateur', isMaster: false, role: { id: 'salvateur' },
      actionSubmitted: false, actionSkipped: false, salvateurPreviousTargetId: 'alice',
    },
  });
  const panel = harness.renderNightPanel();
  const buttons = panel.querySelectorAll('button');
  assert.equal(buttons.length, 4);
  assert.equal(buttons.at(-1)?.getAttribute('disabled'), '');
  await harness.click(buttons[0]!);
  assert.equal(harness.salvateurTarget(), 'bob');
  await harness.click(buttons[2]!);
  assert.equal(harness.salvateurTarget(), 'salvateur');
  const updated = harness.renderNightPanel().querySelectorAll('button');
  assert.equal(updated.at(-1)?.getAttribute('disabled'), null);
});

test('le Voleur ne peut pas conserver son rôle quand les deux cartes écartées sont des loups', () => {
  const harness = createHarness(false);
  harness.applyState({
    public: {
      phase: 'night', day: 1, night: { number: 1, step: 'thief' }, revision: 1,
      players: [{ id: 'thief', name: 'Voleur', alive: true, photo: null }],
      clients: [], settings: { sharedScreenMode: false },
    },
    you: {
      playerId: 'thief', isMaster: false, role: { id: 'voleur', name: 'Voleur' },
      actionSubmitted: false, actionSkipped: false,
      extraCards: [
        { id: 'loup', name: 'Loup-Garou', accent: '#b04343' },
        { id: 'loup', name: 'Loup-Garou', accent: '#b04343' },
      ],
    },
  });

  const buttons = harness.renderNightPanel().querySelectorAll('button');
  assert.equal(buttons.length, 3);
  assert.equal(buttons.filter((button) => button.className === 'btn').length, 0);
  assert.equal(buttons.filter((button) => button.className === 'btn btn-primary').length, 1);
  assert.equal(buttons.at(-1)?.getAttribute('disabled'), '');
});

test('le Chasseur doit choisir une cible dans l’interface sans bouton pour passer', () => {
  const harness = createHarness(false);
  harness.applyState({
    public: {
      phase: 'hunter', day: 1, revision: 2, pendingHunters: ['hunter'],
      players: [
        { id: 'hunter', name: 'Chasseur', alive: false, photo: null },
        { id: 'target', name: 'Cible', alive: true, photo: null },
      ],
      clients: [], settings: { sharedScreenMode: false, revealRoleOnDeath: true },
    },
    you: { playerId: 'hunter', isMaster: false, role: { id: 'chasseur' }, hunterPending: true },
  });

  const buttons = harness.renderHunterPanel().querySelectorAll('button');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0]?.className, 'pick');
  assert.equal(buttons.some((button) => button.className.includes('btn-ghost')), false);
});

test('le maire éliminé choisit son successeur dans l’interface', async () => {
  const harness = createHarness(false);
  const requests: Array<{ route: string; options: ApiOptions | undefined }> = [];
  harness.setApi((route, options) => {
    requests.push({ route, options });
    return null;
  });
  harness.applyState({
    public: {
      phase: 'succession', day: 2, revision: 3, pendingMayorSuccessorId: 'mayor',
      players: [
        { id: 'mayor', name: 'Ancien maire', alive: false, photo: null },
        { id: 'successor', name: 'Successeur', alive: true, photo: null },
      ],
      clients: [], settings: { sharedScreenMode: false, revealRoleOnDeath: true },
    },
    you: { playerId: 'mayor', isMaster: false, mayorSuccessionPending: true },
  });

  const buttons = harness.renderSuccessionPanel().querySelectorAll('button');
  assert.equal(buttons.length, 1);
  await harness.click(buttons[0]!);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.route, '/api/actions/mayor-succession');
  assert.equal((requests[0]?.options?.body as { targetId?: string })?.targetId, 'successor');
});

test('un ancien minuteur ne désarme pas une confirmation plus récente', async () => {
  const harness = createHarness(false, true);
  let confirmations = 0;
  const onConfirm = () => { confirmations += 1; };
  const first = harness.twoStepButton('Supprimer', onConfirm, { key: 'delete-profile' });
  await harness.click(first);
  const armed = harness.twoStepButton('Supprimer', onConfirm, { key: 'delete-profile' });
  await harness.click(armed);
  assert.equal(confirmations, 1);
  assert.equal(harness.confirmation('delete-profile'), undefined);
  const rearmed = harness.twoStepButton('Supprimer', onConfirm, { key: 'delete-profile' });
  await harness.click(rearmed);
  assert.equal(harness.confirmation('delete-profile'), true);
  assert.equal(harness.fireTimer(0), false);
  assert.equal(harness.confirmation('delete-profile'), true);
  harness.fireTimer(1);
  assert.equal(harness.confirmation('delete-profile'), undefined);
});

test('un minuteur d’une ancienne session ne désarme pas la nouvelle', async () => {
  const harness = createHarness(false, true);
  const first = harness.twoStepButton('Supprimer', () => null, { key: 'delete-profile' });
  await harness.click(first);
  harness.resetSession();
  const second = harness.twoStepButton('Supprimer', () => null, { key: 'delete-profile' });
  await harness.click(second);
  assert.equal(harness.confirmation('delete-profile'), true);
  harness.fireTimer(0);
  assert.equal(harness.confirmation('delete-profile'), true);
});

test('le reset de session interrompt l’audio et efface son état', async () => {
  const harness = createHarness(false, true);
  harness.seedAudioState();
  const playback = harness.playAudioElement('blob:old-session');
  const before = harness.audioSnapshot();
  assert.equal(before.pauseCalls, 0);
  assert.equal(before.cancelCalls, 0);
  assert.equal(before.currentStop, true);
  assert.equal(before.unlocked, true);
  assert.equal(before.played, 1);
  harness.resetSession();
  const after = harness.audioSnapshot();
  assert.equal(after.pauseCalls, 1);
  assert.equal(after.cancelCalls, 1);
  assert.equal(after.currentStop, false);
  assert.equal(after.unlocked, false);
  assert.equal(after.played, 0);
  assert.equal(await playback, false);
});
