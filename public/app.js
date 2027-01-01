'use strict';
// @ts-check

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else if (key === 'dataset') for (const [d, v] of Object.entries(value)) node.dataset[d] = v;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  appendChildren(node, children);
  return node;
}

function emptyState(text) {
  return h('p', { class: 'empty' }, text);
}

function fmtTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function toast(message, kind = 'error') {
  const box = document.getElementById('toasts');
  if (!box) return;
  const node = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
  box.append(node);
  setTimeout(() => node.classList.add('toast-out'), 4200);
  setTimeout(() => node.remove(), 5200);
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

function showPinModal(pin, name) {
  if (activeModalClose) activeModalClose();
  const root = document.getElementById('modal-root');
  root.replaceChildren();
  const previouslyFocused = /** @type {any} */ (document.activeElement);
  const close = () => {
    root.replaceChildren();
    document.removeEventListener('keydown', onKeydown, true);
    if (activeModalClose === close) activeModalClose = null;
    if (previouslyFocused && previouslyFocused.isConnected && previouslyFocused.focus) previouslyFocused.focus();
  };
  const focusables = () => /** @type {any[]} */ ([...root.querySelectorAll('button')].filter((node) => !node.disabled));
  const onKeydown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (!items.includes(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  const confirm = h('button', { class: 'btn btn-primary btn-big', type: 'button', onclick: close }, 'J’ai noté le code');
  const copy = h('button', {
    class: 'btn btn-ghost btn-big', type: 'button',
    onclick: async () => {
      const copied = await copyText(pin);
      toast(copied ? 'Code copié.' : 'Copie impossible : notez le code avant de fermer.', copied ? 'success' : 'error');
    },
  }, 'Copier le code');
  const card = h('div', { class: 'modal-card' },
    h('h2', {}, 'Code privé du profil'),
    h('p', {}, 'Transmettez ce code à ', h('strong', {}, name), ' : il lui permettra de revendiquer son profil sur son écran.'),
    h('p', { class: 'pin-display' }, pin),
    h('p', { class: 'note' }, 'Ce code ne sera plus affiché. Sans lui, l’écran maître peut en générer un nouveau dans le salon.'),
    copy,
    confirm);
  const overlay = h('div', { class: 'modal-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Code privé du profil' }, card);
  root.append(overlay);
  activeModalClose = close;
  document.addEventListener('keydown', onKeydown, true);
  confirm.focus();
}

const ROLE_IDS = ['chasseur', 'cupidon', 'loup', 'petite_fille', 'villageois', 'sorciere', 'salvateur', 'voleur', 'voyante'];

const ROLE_META = {
  chasseur: { id: 'chasseur', name: 'Chasseur', team: 'village', description: 'Une dernière balle pour venger sa mort.', rule: 'Lorsqu’il meurt, il doit choisir un autre joueur vivant et l’éliminer aussitôt. Il ne peut pas passer son tir.', accent: '#c98b4b' },
  cupidon: { id: 'cupidon', name: 'Cupidon', team: 'village', description: 'Deux cœurs liés, un destin commun.', rule: 'Lors de la première nuit, désigne deux amoureux. Si l’un meurt, l’autre meurt aussi. Seule une paire formée d’un Loup-Garou et d’un Villageois gagne ensemble lorsqu’elle est seule en vie.', accent: '#d77c8d' },
  loup: { id: 'loup', name: 'Simple Loup-Garou', team: 'loups', description: 'Sous la lune, la meute ne fait qu’une.', rule: 'Chaque nuit, les loups choisissent ensemble une victime. Ils gagnent lorsque le dernier Villageois est éliminé.', accent: '#b04343' },
  petite_fille: { id: 'petite_fille', name: 'Petite Fille', team: 'village', description: 'Un regard derrière les arbres.', rule: 'Pendant le vote des loups, peut ouvrir les yeux à tout moment pour découvrir leur cible. Aucun suspect ni mort liée à l’espionnage.', accent: '#7ca6a0' },
  villageois: { id: 'villageois', name: 'Simple Villageois', team: 'village', description: 'Le courage ordinaire des gens du village.', rule: 'Ne possède aucun pouvoir nocturne. Sa voix et son vote sont ses seules armes.', accent: '#8b9a72' },
  sorciere: { id: 'sorciere', name: 'Sorcière', team: 'village', description: 'Deux fioles, deux choix irréversibles.', rule: 'Possède une potion de guérison et une potion de poison, utilisables une seule fois chacune dans toute la partie.', accent: '#8c72ad' },
  salvateur: { id: 'salvateur', name: 'Salvateur', team: 'village', description: 'Une main protectrice veille sur le village pendant son sommeil.', rule: 'Chaque nuit, protège un joueur vivant, y compris vous-même : il résiste uniquement à la morsure des loups. Le poison, le chagrin des amoureux et la balle du Chasseur ne sont pas couverts. Impossible de protéger la même personne deux nuits de suite.', accent: '#c9a75d' },
  voleur: { id: 'voleur', name: 'Voleur', team: 'village', description: 'Le destin aime les cartes cachées.', rule: 'Lors de la première nuit, peut échanger son rôle contre une carte écartée. Si les deux cartes écartées sont des Loups-Garous, il doit obligatoirement en prendre une.', accent: '#b59a5b' },
  voyante: { id: 'voyante', name: 'Voyante', team: 'village', description: 'La vérité se murmure à une seule personne.', rule: 'Chaque nuit, découvre secrètement le rôle exact d’un autre joueur.', accent: '#5f8fb3' },
};

let rolesMeta = { ...ROLE_META };

const ROLE_SVG = {
  loup: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5l7 9M38 5l-7 9"/><path d="M12 15c-2 8 0 15 6 19 3 2 9 2 12 0 6-4 8-11 6-19-4-3-8-4-12-4s-8 1-12 4z"/><path d="M18 23h.01M30 23h.01"/><path d="M24 26v4l-3 2M24 30l3 2"/><path d="M20 36c2 1.5 6 1.5 8 0"/></svg>',
  voyante: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M24 3v5M8 8l4 4M40 8l-4 4"/><path d="M4 26s8-11 20-11 20 11 20 11-8 11-20 11S4 26 4 26z"/><circle cx="24" cy="26" r="6"/><circle cx="24" cy="26" r="1.6" fill="currentColor" stroke="none"/></svg>',
  sorciere: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 5h10M21 5v11L10 35c-1.5 3 0 7 4 7h20c4 0 5.5-4 4-7L27 16V5"/><path d="M14 30h20"/><circle cx="21" cy="36" r="1.6" fill="currentColor" stroke="none"/><circle cx="28" cy="38" r="1.6" fill="currentColor" stroke="none"/><path d="M24 34v.01"/></svg>',
  salvateur: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M24 4l15 6v10c0 10-6 17-15 22C15 37 9 30 9 20V10l15-6z"/><path d="M24 13l3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6z"/></svg>',
  chasseur: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="13"/><circle cx="24" cy="24" r="4"/><path d="M24 2v7M24 39v7M2 24h7M39 24h7"/></svg>',
  cupidon: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 39S7 30 7 19c0-6 4.5-10 9.5-10 3 0 5 1.8 5.5 3.5C22.5 10.8 24.5 9 27.5 9 32.5 9 37 13 37 19c0 11-15 20-15 20z"/><path d="M5 43L41 7M41 7h-9M41 7v9"/></svg>',
  petite_fille: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M24 4C14 4 8 12 8 22c0 12 8 22 16 22s16-10 16-22C40 12 34 4 24 4z"/><circle cx="24" cy="25" r="7"/><path d="M20.5 24h.01M27.5 24h.01"/><path d="M21 29c1.8 1.4 4.2 1.4 6 0"/><path d="M8 22c5 2 8 2 11 1M40 22c-5 2-8 2-11 1"/></svg>',
  villageois: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M24 44V20"/><path d="M13 4v9a11 11 0 0 0 22 0V4"/><path d="M13 4v6M24 4v9M35 4v6"/><path d="M13 13h22"/></svg>',
  voleur: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17c8-5 14-5 20 0 6-5 12-5 20 0l-3 13c-4 6-10 9-17 9s-13-3-17-9l-3-13z"/><circle cx="15" cy="24" r="3"/><circle cx="33" cy="24" r="3"/><path d="M20 33c2.5 1.5 5.5 1.5 8 0"/></svg>',
};

const STEP_LABEL = { thief: 'Le Voleur', cupid: 'Cupidon', salvateur: 'Le Salvateur', loups: 'Les Loups-Garous', voyante: 'La Voyante', sorciere: 'La Sorcière' };
const STEP_WAIT = {
  thief: 'Le Voleur examine les cartes écartées…',
  cupid: 'Cupidon ajuste son arc dans le silence…',
  salvateur: 'Le Salvateur veille discrètement sur le village…',
  loups: 'La meute chasse dans la forêt. Que le village garde le silence…',
  voyante: 'La Voyante lève le voile du destin…',
  sorciere: 'La Sorcière prépare ses deux fioles…',
};
const PHASE_LABEL = { lobby: 'Salon', mayor: 'Élection du maire', night: 'Nuit', day: 'Jour', vote: 'Vote', reveal: 'Révélation', hunter: 'Le Chasseur', succession: 'Succession du maire', waiting: 'Résolution en cours', game_over: 'Fin de partie' };
const WINNER_LABEL = {
  village: 'Le village de Thiercelieux est sauvé !',
  loups: 'Les Loups-Garous l’emportent…',
  amoureux: 'Les amoureux l’emportent, main dans la main.',
  egalite: 'La partie se termine sans vainqueur.',
};

let S = null;
let token = null;
let roomCode = '';
let clientId = null;
let ws = null;
let reconnectTimer = null;
let reconnectDelay = 1000;
let connState = 'idle';
let activeProfileId = null;
let renderedLayoutKey = '';
let renderFrame = null;
let narrativeScroll = 0;
let narrativeAtBottom = true;
let activeModalClose = null;
let sessionGeneration = 0;
const slotSignatures = new Map();
const actionQueues = new Map();
const stepperPending = new Map();
let stepperRevision = 0;

const ui = {
  form: {},
  busy: new Set(),
  photoData: null,
  claimFor: null,
  confirm: {},
  cupidPick: [],
  wolfTarget: null,
  seerTarget: null,
  salvateurTarget: null,
  thiefPick: null,
  witchHeal: null,
  witchPoison: null,
  globalVoteTarget: null,
  globalVoteChoiceMade: false,
};

const confirmationTimers = new Map();
const audioState = { unlocked: false, played: new Set(), chain: Promise.resolve(), context: null, currentStop: null };

/**
 * @param {string} path
 * @param {{ method?: string, body?: unknown }} [options]
 * @returns {Promise<any>}
 */
async function api(path, { method = 'GET', body } = {}) {
  const headers = /** @type {Record<string, string>} */ ({});
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (resp.status === 204) return null;
  let data = null;
  try { data = await resp.json(); } catch {  }
  if (!resp.ok) {
    const err = /** @type {Error & { status?: number }} */ (new Error((data && data.error) || `Erreur ${resp.status}`));
    err.status = resp.status;
    throw err;
  }
  return data;
}

function busy(key) {
  return Boolean(key) && ui.busy.has(key);
}

function syncBusyFlag() {
  const main = document.getElementById('main');
  if (main) main.setAttribute('aria-busy', ui.busy.size ? 'true' : 'false');
}

function playerActionKey(key) {
  const playerId = actorParams().playerId;
  return playerId ? `${key}.${playerId}` : key;
}

async function runAction(key, fn, opts = {}) {
  const generation = sessionGeneration;
  if (busy(key)) return null;
  if (key) ui.busy.add(key);
  syncBusyFlag();
  render();
  try {
    return await run(fn, opts);
  } finally {
    if (generation === sessionGeneration) {
      if (key) ui.busy.delete(key);
      syncBusyFlag();
      render();
    }
  }
}

function runSequential(key, fn) {
  const generation = sessionGeneration;
  const previous = actionQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(() => {
    if (generation !== sessionGeneration) return null;
    return run(fn);
  });
  actionQueues.set(key, next);
  const clean = () => {
    if (actionQueues.get(key) === next) actionQueues.delete(key);
  };
  next.then(clean, clean);
  return next;
}

function displayedStepperValue(key, value) {
  return stepperPending.get(key)?.value ?? value;
}

function stepperServerValue(pub, key) {
  if (key === 'expectedPlayers') return pub.expectedPlayers;
  if (key.startsWith('role.')) return pub.roleCounts[key.slice(5)];
  return undefined;
}

function changeStepper(key, value, min, max, delta, onChange) {
  const current = displayedStepperValue(key, value);
  const next = Math.min(max, Math.max(min, current + delta));
  if (next === current) return Promise.resolve(null);
  const version = ++stepperRevision;
  const stateRevision = S && typeof S.public.revision === 'number' ? S.public.revision : 0;
  stepperPending.set(key, { value: next, version, stateRevision, settled: false });
  render();
  const request = runSequential(key, async () => {
    await onChange(next);
    return true;
  });
  const settled = (outcome) => {
    const pending = stepperPending.get(key);
    if (!pending || pending.version !== version) return;
    if (!outcome) {
      stepperPending.delete(key);
      render();
      if (S && S.public.phase === 'lobby') refreshState();
      return;
    }
    pending.settled = true;
    scheduleRender();
    if (S && S.public.phase === 'lobby') refreshState();
  };
  request.then(settled, settled);
  return request;
}

async function run(fn, { refresh = true } = {}) {
  const generation = sessionGeneration;
  try {
    const result = await fn();
    if (generation !== sessionGeneration) return null;
    if (result && result.public && result.you) applyState(result);
    if (refresh && (!ws || ws.readyState !== WebSocket.OPEN)) refreshState();
    return result;
  } catch (err) {
    const error = /** @type {Error & { status?: number }} */ (err);
    if (generation !== sessionGeneration) return null;
    if (error.status === 401) { handleSessionExpired(); return null; }
    toast(error.message || 'Action impossible.');
    return null;
  }
}

function setConn(state) {
  connState = state;
  renderTopbar();
}

function connectWs() {
  if (!token) return;
  cleanupWs();
  const generation = sessionGeneration;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  let socket;
  try {
    socket = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
    ws = socket;
  } catch {
    scheduleReconnect();
    return;
  }
  socket.onopen = () => {
    if (generation !== sessionGeneration || ws !== socket) return;
    reconnectDelay = 1000;
    setConn('online');
  };
  socket.onmessage = (event) => {
    if (generation !== sessionGeneration || ws !== socket) return;
    try {
      const state = JSON.parse(event.data);
      if (state && state.public && state.you) applyState(state);
    } catch {  }
  };
  socket.onclose = () => {
    if (generation !== sessionGeneration || ws !== socket) return;
    setConn('offline');
    scheduleReconnect();
  };
  socket.onerror = () => {
    if (generation !== sessionGeneration || ws !== socket) return;
    try { socket.close(); } catch {  }
  };
}

function cleanupWs() {
  if (ws) {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try { ws.close(); } catch {  }
    ws = null;
  }
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  const generation = sessionGeneration;
  reconnectTimer = setTimeout(() => {
    if (generation !== sessionGeneration) return;
    refreshState();
    connectWs();
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 10000);
}

async function refreshState() {
  if (!token) return;
  const generation = sessionGeneration;
  try {
    const state = await api('/api/state');
    if (generation !== sessionGeneration) return;
    if (state && state.public && state.you) applyState(state);
  } catch (err) {
    if (generation === sessionGeneration && err.status === 401) handleSessionExpired();
  }
}

function purgeRoomTokens() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && key.startsWith('lg.token.')) keys.push(key);
  }
  for (const key of keys) localStorage.removeItem(key);
}

function clearConfirmationTimer(key) {
  const timer = confirmationTimers.get(key);
  if (timer !== undefined) clearTimeout(timer);
  confirmationTimers.delete(key);
}

function disarmConfirmation(key) {
  clearConfirmationTimer(key);
  delete ui.confirm[key];
}

function resetConfirmations() {
  for (const timer of confirmationTimers.values()) clearTimeout(timer);
  confirmationTimers.clear();
  ui.confirm = {};
}

function resetSession() {
  sessionGeneration += 1;
  stopAudio();
  audioState.unlocked = false;
  audioState.played.clear();
  purgeRoomTokens();
  if (activeModalClose) activeModalClose();
  token = null;
  clientId = null;
  S = null;
  activeProfileId = null;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  reconnectDelay = 1000;
  cleanupWs();
  if (renderFrame !== null) {
    cancelAnimationFrame(renderFrame);
    renderFrame = null;
  }
  renderedLayoutKey = '';
  slotSignatures.clear();
  narrativeScroll = 0;
  narrativeAtBottom = true;
  ui.busy.clear();
  resetConfirmations();
  ui.claimFor = null;
  actionQueues.clear();
  stepperPending.clear();
  syncBusyFlag();
}

function handleSessionExpired() {
  resetSession();
  setConn('idle');
  render();
  toast('Session expirée : rejoignez le salon.', 'info');
}

function startPolling() {
  setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) refreshState();
  }, 8000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshState();
  });
  window.addEventListener('online', () => { refreshState(); connectWs(); });
}

function stepKey(pub) {
  return `${pub.phase}:${pub.day}:${pub.night ? pub.night.number : 0}:${pub.night ? pub.night.step : ''}`;
}

function resetUiSelections() {
  ui.claimFor = null;
  resetConfirmations();
  ui.cupidPick = [];
  ui.wolfTarget = null;
  ui.seerTarget = null;
  ui.salvateurTarget = null;
  ui.thiefPick = null;
  ui.witchHeal = null;
  ui.witchPoison = null;
  ui.globalVoteTarget = null;
  ui.globalVoteChoiceMade = false;
}

function scheduleRender() {
  if (renderFrame !== null) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = null;
    render();
  });
}

function applyState(state) {
  const prevKey = S ? stepKey(S.public) : '';
  S = state;
  if (!S.you.isMaster && audioState.unlocked) stopAudio();
  const pub = S.public;
  if (S.you.isMaster && ui.form.transferTo) {
    const target = pub.clients.find((client) => client.id === ui.form.transferTo);
    if (!target || target.isMaster || (pub.phase !== 'lobby' && !target.connected)) ui.form.transferTo = '';
  }
  if (pub.phase !== 'lobby') {
    stepperPending.clear();
  } else {
    for (const [key, pending] of stepperPending) {
      if (!pending.settled) continue;
      const serverValue = stepperServerValue(pub, key);
      if (serverValue === pending.value || (serverValue !== undefined && pub.revision > pending.stateRevision)) {
        stepperPending.delete(key);
      }
    }
  }
  if (pub.settings.sharedScreenMode && S.you.isMaster) {
    const ids = (S.you.sharedPlayers || []).map((v) => v.playerId);
    if (!activeProfileId || !ids.includes(activeProfileId)) {
      activeProfileId = S.you.playerId && ids.includes(S.you.playerId) ? S.you.playerId : (ids[0] || null);
    }
  }
  if (stepKey(pub) !== prevKey) resetUiSelections();
  scheduleRender();
  maybeProcessAudio();
}

function playerById(id) {
  return S ? S.public.players.find((p) => p.id === id) || null : null;
}

function playerName(id) {
  const p = playerById(id);
  return p ? p.name : '—';
}

function activeView() {
  if (!S) return null;
  if (S.public.settings.sharedScreenMode && S.you.isMaster) {
    return (S.you.sharedPlayers || []).find((v) => v.playerId === activeProfileId) || null;
  }
  return S.you;
}

function actorParams() {
  if (S && S.public.settings.sharedScreenMode && S.you.isMaster && activeProfileId) {
    return { playerId: activeProfileId };
  }
  return {};
}

function unlockDeviceAudio() {
  try {
    const Context = /** @type {any} */ (window).AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (Context) {
      if (!audioState.context) audioState.context = new Context();
      audioState.context.resume().catch(() => undefined);
    }
  } catch {  }
  try {
    if ('speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(' ');
      utterance.volume = 0;
      window.speechSynthesis.speak(utterance);
    }
  } catch {  }
}

function stopAudio() {
  if (audioState.currentStop) {
    try { audioState.currentStop(); } catch {  }
    audioState.currentStop = null;
  }
  try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch {  }
  audioState.chain = Promise.resolve();
}

function maybeProcessAudio() {
  if (!S || !S.you.isMaster || !audioState.unlocked) return;
  const queue = S.you.audioQueue || [];
  for (const item of queue) {
    if (audioState.played.has(item.id) || item.status === 'pending') continue;
    audioState.played.add(item.id);
    audioState.chain = audioState.chain.then(() => playNarration(item)).catch(() => undefined);
  }
}

async function playNarration(item) {
  if (!S || !S.you.isMaster) return;
  let ok = false;
  if (item.status === 'ready' && item.audioUrl) {
    try {
      const resp = await fetch(item.audioUrl, { headers: { Authorization: `Bearer ${token}` } });
      if (resp.ok && S && S.you.isMaster) ok = await playAudioBlob(await resp.blob());
    } catch { ok = false; }
  }
  if (!S || !S.you.isMaster) return;
  if (!ok) await speakText(item.text);
  if (!S || !S.you.isMaster) return;
  try {
    await api(`/api/narration/${encodeURIComponent(item.id)}/played`, { method: 'POST' });
  } catch {  }
}

async function playAudioBlob(blob) {
  const context = audioState.context;
  if (context) {
    try {
      if (context.state === 'suspended') await context.resume();
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      return await new Promise((resolve) => {
        let settled = false;
        let timer = null;
        const done = (value) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (audioState.currentStop === stop) audioState.currentStop = null;
          resolve(value);
        };
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        const stop = () => { try { source.stop(); } catch {  } done(false); };
        audioState.currentStop = stop;
        source.onended = () => done(true);
        timer = setTimeout(() => done(false), Math.min(60000, Math.max(5000, (buffer.duration + 2) * 1000)));
        source.start();
      });
    } catch {  }
  }
  const url = URL.createObjectURL(blob);
  try { return await playAudioElement(url); } finally { URL.revokeObjectURL(url); }
}

function playAudioElement(url) {
  return new Promise((resolve) => {
    const el = new Audio(url);
    let settled = false;
    let timer = null;
    const done = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      el.onended = null;
      el.onerror = null;
      if (audioState.currentStop === stop) audioState.currentStop = null;
      resolve(value);
    };
    const stop = () => { el.pause(); done(false); };
    audioState.currentStop = stop;
    el.onended = () => done(true);
    el.onerror = () => done(false);
    timer = setTimeout(() => done(false), 60000);
    el.play().catch(() => done(false));
  });
}

function speakText(text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) { resolve(); return; }
    let settled = false;
    let timer = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'fr-FR';
      utterance.rate = 0.98;
      const voices = window.speechSynthesis.getVoices();
      const fr = voices.find((voice) => (voice.lang || '').toLowerCase().startsWith('fr'));
      if (fr) utterance.voice = fr;
      utterance.onend = done;
      utterance.onerror = done;
      timer = setTimeout(() => { window.speechSynthesis.cancel(); done(); }, Math.min(45000, Math.max(8000, text.length * 90)));
      window.speechSynthesis.speak(utterance);
    } catch { done(); }
  });
}

function field(label, model, attrs = {}) {
  const input = h('input', {
    class: 'input',
    type: 'text',
    dataset: { model },
    value: ui.form[model] || '',
    ...attrs,
  });
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

function stepper(value, min, max, onChange, label, key = label) {
  const displayed = displayedStepperValue(key, value);
  const change = (delta) => changeStepper(key, displayed, min, max, delta, onChange);
  return h('div', { class: 'stepper', role: 'group', 'aria-label': label },
    h('button', { class: 'btn btn-step', type: 'button', 'aria-label': 'Diminuer', dataset: { focusKey: `${label}:minus` }, disabled: displayed <= min, onclick: () => change(-1) }, '−'),
    h('span', { class: 'stepper-value' }, String(displayed)),
    h('button', { class: 'btn btn-step', type: 'button', 'aria-label': 'Augmenter', dataset: { focusKey: `${label}:plus` }, disabled: displayed >= max, onclick: () => change(1) }, '+'));
}

function twoStepButton(label, onConfirm, opts = {}) {
  const key = opts.key || label;
  const armed = ui.confirm[key] === true;
  return h('button', {
    class: `btn ${opts.class || 'btn-ghost'}`,
    type: 'button',
    disabled: Boolean(opts.disabled),
    dataset: { focusKey: opts.focusKey || key },
    onclick: async () => {
      if (!armed) {
        clearConfirmationTimer(key);
        ui.confirm[key] = true;
        render();
        const timer = setTimeout(() => {
          if (confirmationTimers.get(key) !== timer) return;
          disarmConfirmation(key);
          render();
        }, 4000);
        confirmationTimers.set(key, timer);
        return;
      }
      disarmConfirmation(key);
      await onConfirm();
    },
  }, armed ? (opts.confirmLabel || 'Confirmer ?') : label);
}

function avatarOf(player, cls = 'pick') {
  if (player.photo) {
    const separator = player.photo.includes('?') ? '&' : '?';
    const src = `${player.photo}${separator}token=${encodeURIComponent(token || '')}`;
    return h('img', { class: `${cls}-photo`, src, alt: '' });
  }
  return h('span', { class: `${cls}-avatar`, 'aria-hidden': 'true' }, player.name.slice(0, 1).toUpperCase());
}

function pickGrid(players, selectedId, onPick, { multi = false, selectedIds = [] } = {}) {
  const grid = h('div', { class: 'pick-grid' });
  for (const p of players) {
    const selected = multi ? selectedIds.includes(p.id) : selectedId === p.id;
    grid.append(h('button', {
      class: `pick ${selected ? 'pick-selected' : ''}`,
      type: 'button',
      'aria-pressed': selected ? 'true' : 'false',
      onclick: () => onPick(p.id),
    }, avatarOf(p), h('span', { class: 'pick-name' }, p.name)));
  }
  return grid;
}

function roleIcon(roleId) {
  const icon = h('div', { class: 'role-icon' });
  icon.innerHTML = ROLE_SVG[roleId] || '';
  return icon;
}

function focusLabel(el) {
  return `${el.tagName}|${(el.textContent || '').trim()}|${el.getAttribute('aria-label') || ''}`;
}

function captureFocus() {
  const el = /** @type {any} */ (document.activeElement);
  const main = /** @type {any} */ (document.getElementById('main'));
  if (!el || !main || !main.contains(el)) return null;
  if (el.dataset && el.dataset.model) {
    let start = null; let end = null;
    try { start = el.selectionStart; end = el.selectionEnd; } catch {  }
    return { kind: 'model', key: el.dataset.model, start, end };
  }
  if (el.dataset && el.dataset.focusKey) {
    return { kind: 'key', key: el.dataset.focusKey };
  }
  if (el.matches('button, a[href], select')) {
    return { kind: 'label', key: focusLabel(el) };
  }
  return null;
}

function restoreFocus(focus) {
  if (!focus) return;
  const main = /** @type {any} */ (document.getElementById('main'));
  if (!main) return;
  if (focus.kind === 'key') {
    const el = [...main.querySelectorAll('[data-focus-key]')].find((candidate) => candidate.dataset.focusKey === focus.key);
    if (el) el.focus();
    return;
  }
  if (focus.kind === 'model') {
    const el = [...main.querySelectorAll('[data-model]')].find((candidate) => candidate.dataset.model === focus.key);
    if (!el) return;
    el.focus();
    if (focus.start !== null && focus.start !== undefined) {
      try { el.setSelectionRange(focus.start, focus.end); } catch {  }
    }
    return;
  }
  for (const el of main.querySelectorAll('button, a[href], select')) {
    if (focusLabel(el) === focus.key) { el.focus(); return; }
  }
}

function signature(value) {
  return JSON.stringify(value, (key, nested) => {
    if (key === 'serverTime' || key === 'revision') return undefined;
    if (nested instanceof Set) return [...nested].sort();
    if (key === 'photoData' && typeof nested === 'string') return `${nested.length}:${nested.slice(-12)}`;
    return nested;
  }) || '';
}

function renderSlot(container, key, factory, cardSignature) {
  const fullKey = `${renderedLayoutKey}/${key}`;
  const existing = Array.from(container.children).find((child) => child.dataset.slot === key);
  if (existing && slotSignatures.get(fullKey) === cardSignature) return;
  const node = factory();
  if (!node) {
    if (existing) existing.remove();
    slotSignatures.delete(fullKey);
    return;
  }
  node.dataset.slot = key;
  if (existing) existing.replaceWith(node);
  else container.append(node);
  slotSignatures.set(fullKey, cardSignature);
}

function orderSlots(container, keys) {
  const children = Array.from(container.children);
  const nodes = keys.map((key) => children.find((child) => child.dataset.slot === key)).filter(Boolean);
  if (nodes.length === children.length && nodes.every((node, index) => node === children[index])) return;
  for (const node of nodes) container.append(node);
}

function render() {
  renderTopbar();
  const main = document.getElementById('main');
  if (!main) return;
  const focus = captureFocus();
  if (!S) {
    renderedLayoutKey = '';
    slotSignatures.clear();
    main.replaceChildren(renderJoinCard());
    restoreFocus(focus);
    return;
  }
  const pub = S.public;
  const mode = `${pub.phase === 'lobby' ? 'lobby' : 'game'}:${S.you.isMaster ? 'master' : 'player'}:${S.you.clientId}`;
  if (mode !== renderedLayoutKey) {
    renderedLayoutKey = mode;
    slotSignatures.clear();
    const layout = h('div', { class: 'layout' });
    layout.append(h('div', { class: 'col' }), h('div', { class: 'col' }));
    main.replaceChildren(layout);
  }
  const layout = main.firstElementChild;
  if (!layout) return;
  const colA = layout.children[0];
  const colB = layout.children[1];
  const uiKey = signature([ui, rolesMeta]);
  const stepperKey = signature([...stepperPending.entries()]);
  const youKey = signature(S.you);
  if (pub.phase === 'lobby') {
    renderSlot(colA, 'village', renderVillageCard, signature([pub.expectedPlayers, pub.players, pub.deckSize, pub.extraCardCount, pub.roleCounts, pub.settings, uiKey, stepperKey]));
    renderSlot(colA, 'profiles', renderProfilesCard, signature([pub.players, pub.clients, S.you.playerId, S.you.isMaster, S.you.clientId, uiKey]));
    renderSlot(colA, 'roles', renderRolesCard, signature([pub.roleCounts, pub.deckSize, pub.extraCardCount, uiKey, stepperKey]));
    renderSlot(colA, 'options', renderOptionsCard, signature([pub.settings, uiKey]));
    renderSlot(colB, 'private', renderPrivateCard, signature([youKey, pub.settings, pub.phase, pub.day, pub.night, activeProfileId, uiKey]));
    renderSlot(colB, 'clients', renderClientsCard, signature([pub.clients, uiKey]));
    renderSlot(colB, 'players', renderPlayersCard, signature([pub.players, pub.phase, pub.lastVoteResult, S.you.playerId, S.you.clientId]));
  } else {
    renderSlot(colA, 'banner', renderBanner, signature([pub.phase, pub.day, pub.night, pub.lastNightDeadIds, pub.winner, pub.players]));
    renderSlot(colA, 'private', renderPrivateCard, signature([youKey, pub.settings, pub.phase, pub.day, pub.night, activeProfileId, uiKey]));
    renderSlot(colA, 'action', renderActionPanel, signature([pub, youKey, activeProfileId, uiKey]));
    renderSlot(colB, 'players', renderPlayersCard, signature([pub.players, pub.phase, pub.lastVoteResult, S.you.playerId, S.you.clientId]));
    renderSlot(colB, 'narrative', renderNarrativeCard, signature([pub.narrative, pub.phase]));
  }
  if (S.you.isMaster) renderSlot(colA, 'master', renderMasterPanel, signature([pub, youKey, uiKey]));
  if (pub.phase === 'lobby') {
    orderSlots(colA, ['village', 'profiles', 'roles', 'options', 'master']);
    orderSlots(colB, ['private', 'clients', 'players']);
  } else {
    orderSlots(colA, ['banner', 'private', 'action', 'master']);
    orderSlots(colB, ['players', 'narrative']);
  }
  restoreFocus(focus);
}

function renderTopbar() {
  const bar = document.getElementById('topbar');
  if (!bar) return;
  const connLabel = { online: 'Connecté', offline: 'Reconnexion…', idle: 'Hors ligne' }[connState];
  bar.replaceChildren(
    h('div', { class: 'brand' },
      h('span', { class: 'brand-title' }, 'Loup-Garou'),
      h('span', { class: 'brand-sub' }, 'Thiercelieux')),
    h('div', { class: 'topbar-meta' },
      S ? h('span', { class: 'chip chip-room' }, `Salon ${S.public.roomCode}`) : null,
      S ? h('span', { class: 'chip' }, PHASE_LABEL[S.public.phase] + (S.public.day ? ` · J${S.public.day}` : '')) : null,
      h('span', { class: `conn-dot ${connState}` }, connLabel)));
}

function renderJoinCard() {
  const card = h('section', { class: 'card join-card' },
    h('h2', { class: 'join-title' }, 'Loup-Garou'),
    h('p', { class: 'join-sub' }, 'Le village de Thiercelieux vous attend.'));
  if (!roomCode) {
    card.append(field('Code du salon (sur la console Mac)', 'joinRoom', {
      placeholder: 'Ex. 7K2M', maxlength: 4, autocapitalize: 'characters', autocomplete: 'off',
    }));
  } else {
    card.append(h('p', { class: 'note' }, 'Salon ', h('strong', {}, roomCode)));
    card.append(h('button', {
      class: 'btn btn-ghost', type: 'button', disabled: busy('join'),
      onclick: () => {
        resetSession();
        roomCode = '';
        ui.form.joinRoom = '';
        ui.form.joinName = '';
        history.replaceState(null, '', location.pathname);
        setConn('idle');
        render();
      },
    }, 'Changer de salon'));
  }
  card.append(field('Nom de cet écran', 'joinName', {
    placeholder: 'Ex. Téléphone de Camille', maxlength: 24, autocomplete: 'off',
  }));
  card.append(h('button', { class: 'btn btn-primary btn-big', type: 'button', onclick: submitJoin, disabled: busy('join') }, 'Rejoindre le salon'));
  return card;
}

async function submitJoin() {
  const name = (ui.form.joinName || '').trim();
  let target = roomCode;
  if (!target) {
    const code = (ui.form.joinRoom || '').trim().toUpperCase();
    if (code.length < 4) { toast('Entrez le code à 4 caractères affiché sur la console Mac.'); return; }
    target = code;
  }
  if (name.length < 2 || name.length > 24) { toast('Le nom de l’écran doit contenir entre 2 et 24 caractères.'); return; }
  const result = await runAction('join', () => api('/api/session', { method: 'POST', body: { roomCode: target, name } }), { refresh: false });
  if (!result || !result.token) return;
  token = result.token;
  clientId = result.clientId;
  roomCode = target;
  history.replaceState(null, '', `?room=${encodeURIComponent(target)}`);
  localStorage.setItem(`lg.token.${target}`, token);
  localStorage.setItem(`lg.name.${target}`, name);
  applyState(result.state);
  connectWs();
}

function lobbyChecks(pub) {
  const players = pub.players.length;
  const deck = pub.deckSize;
  const extra = deck - players;
  const wolves = pub.roleCounts.loup || 0;
  const checks = [
    { ok: players === pub.expectedPlayers, label: `${players}/${pub.expectedPlayers} profils créés` },
    { ok: players >= 6, label: 'Au moins 6 joueurs' },
    { ok: extra >= 0 && extra <= 2, label: `Paquet de ${deck} cartes : ${extra} carte(s) écartée(s) (0, 1 ou 2 attendues)` },
    { ok: wolves >= 1, label: 'Au moins un Loup-Garou dans le paquet' },
    { ok: wolves < deck, label: 'Au moins un joueur du village' },
  ];
  if (!pub.settings.sharedScreenMode) {
    const allClaimed = pub.players.every((p) => p.claimed && p.connected);
    checks.push({ ok: allClaimed, label: 'Chaque profil associé à un écran connecté (ou mode passe-téléphone activé)' });
  }
  return checks;
}

function renderVillageCard() {
  const pub = S.public;
  const card = h('section', { class: 'card' }, h('h2', {}, 'Le village'));
  card.append(h('div', { class: 'stepper-row' },
    h('span', {}, 'Joueurs attendus'),
    stepper(pub.expectedPlayers, 6, 18,
      (v) => api('/api/lobby/expected-players', { method: 'PUT', body: { count: v } }),
      'Nombre de joueurs attendus', 'expectedPlayers')));
  card.append(h('p', { class: 'note' },
    `${pub.players.length} profil(s) créé(s) · Paquet : ${pub.deckSize} cartes · ${pub.extraCardCount} carte(s) écartée(s)`));
  const checks = lobbyChecks(pub);
  const ul = h('ul', { class: 'checklist' });
  for (const c of checks) ul.append(h('li', { class: c.ok ? 'check-ok' : 'check-ko' }, `${c.ok ? '✓' : '✗'} ${c.label}`));
  card.append(ul);
  return card;
}

function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const min = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - min) / 2, (img.height - min) / 2, min, min, 0, 0, size, size);
        URL.revokeObjectURL(url);
        let quality = 0.85;
        let data = canvas.toDataURL('image/jpeg', quality);
        while (data.length > 480000 && quality > 0.4) {
          quality -= 0.1;
          data = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(data);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(new Error('Image illisible.'));
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
    img.src = url;
  });
}

async function addProfile() {
  const pub = S.public;
  const name = (ui.form.newName || '').trim();
  const pin = (ui.form.newPin || '').trim();
  if (name.length < 2 || name.length > 24) { toast('Le nom du joueur doit contenir entre 2 et 24 caractères.'); return; }
  if (pin && !/^\d{4}$/.test(pin)) { toast('Le code privé doit contenir exactement 4 chiffres (ou laisser vide pour un code généré).'); return; }
  const body = { name, photo: ui.photoData || null };
  if (pin) body.pin = pin;
  const result = await runAction('addProfile', () => api('/api/players', { method: 'POST', body }));
  if (result && result.pin) {
    ui.form.newName = '';
    ui.form.newPin = '';
    ui.photoData = null;
    showPinModal(result.pin, result.name);
    render();
  }
}

function renderProfileItem(p) {
  const pub = S.public;
  const you = S.you;
  const item = h('li', {});
  const owner = pub.clients.find((c) => c.playerName === p.name);
  const main = h('div', { class: 'profile-main' },
    avatarOf(p, 'player'),
    h('div', {},
      h('div', { class: 'client-name' }, p.name),
      h('div', { class: 'note' },
        you.playerId === p.id ? 'C’est votre profil' : (p.claimed ? `Associé à ${owner ? owner.name : 'un écran'}${p.connected ? '' : ' (hors ligne)'}` : 'Libre — à revendiquer avec son code PIN'))));
  item.append(main);
  const actions = h('div', { class: 'profile-actions' });
  if (you.playerId === p.id) {
    actions.append(h('button', {
      class: 'btn btn-ghost', type: 'button', disabled: busy('unclaim'), dataset: { focusKey: `profile.${p.id}.unclaim` },
      onclick: () => runAction('unclaim', () => api(`/api/players/${encodeURIComponent(p.id)}/unclaim`, { method: 'POST' })),
    }, 'Se désassocier'));
  } else if (!p.claimed) {
    actions.append(h('button', {
      class: 'btn', type: 'button', dataset: { focusKey: `profile.${p.id}.claim-toggle` },
      onclick: () => { ui.claimFor = ui.claimFor === p.id ? null : p.id; render(); },
    }, 'Revendiquer'));
  }
  if (you.isMaster) {
    actions.append(h('button', {
      class: 'btn btn-ghost', type: 'button', disabled: busy(`resetPin.${p.id}`), dataset: { focusKey: `profile.${p.id}.reset-pin` },
      onclick: async () => {
        const result = await runAction(`resetPin.${p.id}`, () => api(`/api/players/${encodeURIComponent(p.id)}/reset-pin`, { method: 'POST' }));
        if (result && result.pin) showPinModal(result.pin, p.name);
      },
    }, 'Nouveau PIN'));
  }
  actions.append(twoStepButton('Supprimer', () => runAction(`del.${p.id}`, () => api(`/api/players/${encodeURIComponent(p.id)}`, { method: 'DELETE' })), {
    key: `del.${p.id}`, class: 'btn-danger', confirmLabel: 'Confirmer ?', disabled: busy(`del.${p.id}`),
  }));
  item.append(actions);
  if (ui.claimFor === p.id) {
    const pinModel = `claimPin.${p.id}`;
    item.append(h('div', { class: 'pin-form' },
      h('input', {
        class: 'input', type: 'password', inputmode: 'numeric', maxlength: 4,
        placeholder: 'PIN 4 chiffres', 'aria-label': `Code PIN de ${p.name}`,
        dataset: { model: pinModel }, value: ui.form[pinModel] || '',
      }),
      h('button', {
        class: 'btn btn-primary', type: 'button', dataset: { focusKey: `profile.${p.id}.claim-submit` },
        onclick: async () => {
          const pin = (ui.form[pinModel] || '').trim();
          if (!/^\d{4}$/.test(pin)) { toast('Le code privé contient exactement 4 chiffres.'); return; }
          const result = await runAction(`claim.${p.id}`, () => api(`/api/players/${encodeURIComponent(p.id)}/claim`, { method: 'POST', body: { pin } }));
          if (result) { ui.claimFor = null; ui.form[pinModel] = ''; toast(`Profil ${p.name} revendiqué.`, 'success'); }
        },
        disabled: busy(`claim.${p.id}`),
      }, 'Valider')));
  }
  return item;
}

function renderProfilesCard() {
  const pub = S.public;
  const card = h('section', { class: 'card' }, h('h2', {}, `Profils des joueurs (${pub.players.length}/18)`));
  if (pub.players.length < 18) {
    const fileInput = h('input', {
      class: 'input', type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-label': 'Photo du joueur',
    });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (file.size > 8000000) { toast('Choisissez une image de moins de 8 Mo.'); return; }
      try {
        ui.photoData = await compressPhoto(file);
        render();
      } catch (error) {
        toast(error.message || 'Image illisible.');
      }
    });
    const form = h('div', { class: 'form-grid' },
      field('Nom du joueur', 'newName', { placeholder: 'Ex. Camille', maxlength: 24, autocomplete: 'off' }),
      field('Code PIN à 4 chiffres (vide = généré automatiquement)', 'newPin', {
        placeholder: 'Ex. 4821', inputmode: 'numeric', maxlength: 4, autocomplete: 'off',
      }),
      h('label', { class: 'field' }, h('span', {}, 'Photo (facultative)'), fileInput),
      ui.photoData ? h('img', { class: 'photo-preview', src: ui.photoData, alt: 'Aperçu du profil' }) : null,
      ui.photoData ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.photoData = null; render(); } }, 'Retirer la photo') : null,
      h('button', { class: 'btn btn-primary', type: 'button', onclick: addProfile, disabled: busy('addProfile') }, 'Ajouter ce profil'));
    card.append(form);
  }
  if (pub.players.length) {
    const list = h('ul', { class: 'profile-list' });
    for (const player of pub.players) list.append(renderProfileItem(player));
    card.append(list);
  } else {
    card.append(emptyState('Aucun profil pour le moment. Ajoutez les joueurs depuis n’importe quel écran.'));
  }
  return card;
}

function renderRolesCard() {
  const pub = S.public;
  const card = h('section', { class: 'card' },
    h('h2', {}, `Paquet de cartes (${pub.deckSize} cartes, ${pub.extraCardCount} écartée(s))`));
  const grid = h('div', { class: 'roles-grid' });
  for (const id of ROLE_IDS) {
    const meta = rolesMeta[id] || ROLE_META[id];
    const count = pub.roleCounts[id] || 0;
    const roleCard = h('article', { class: 'role-card' });
    roleCard.style.setProperty('--accent', meta.accent || '#c98b4b');
    roleCard.append(
      roleIcon(id),
      h('h3', {}, meta.name),
      h('span', { class: `chip ${meta.team === 'loups' ? 'chip-wolf' : ''}` }, meta.team === 'loups' ? 'Clan des loups' : 'Village'),
      h('p', { class: 'role-desc' }, meta.description),
      h('div', { class: 'role-stepper' },
        stepper(count, 0, id === 'loup' || id === 'villageois' ? 18 : 1,
          (v) => api(`/api/lobby/roles/${encodeURIComponent(id)}`, { method: 'PUT', body: { count: v } }),
          `Nombre de cartes ${meta.name}`, `role.${id}`)));
    grid.append(roleCard);
  }
  card.append(grid);
  return card;
}

function renderOptionsCard() {
  const pub = S.public;
  const card = h('section', { class: 'card' }, h('h2', {}, 'Options de partie'));
  const bind = (key, label, hint) => h('label', { class: 'checkbox-row' },
    h('input', {
      type: 'checkbox',
      checked: Boolean(pub.settings[key]),
      onchange: (event) => {
        const checked = event.target.checked;
        runSequential(`setting.${key}`, () => api('/api/lobby/settings', { method: 'PUT', body: { [key]: checked } }));
      },
    }),
    h('span', {}, h('strong', {}, label), h('br'), h('span', { class: 'note' }, hint)));
  card.append(
    bind('revealRoleOnDeath', 'Révéler le rôle à la mort', 'Le rôle des joueurs éliminés est affiché à tous.'),
    bind('sharedScreenMode', 'Mode passe-téléphone', 'Un seul écran (le maître) fait circuler les rôles : chaque profil est choisi à tour de rôle.'));
  return card;
}

function renderClientsCard() {
  const pub = S.public;
  const card = h('section', { class: 'card' }, h('h2', {}, 'Écrans connectés'));
  const list = h('ul', { class: 'client-list' });
  for (const c of pub.clients) {
    list.append(h('li', {},
      h('span', { class: `conn-dot ${c.connected ? 'online' : 'offline'}` }, c.connected ? 'En ligne' : 'Hors ligne'),
      h('span', { class: 'client-name' }, c.name),
      c.isMaster ? h('span', { class: 'chip chip-amber' }, 'Maître') : null,
      h('span', { class: 'note' }, c.playerName ? `→ ${c.playerName}` : 'sans profil'),
      S.you.isMaster && c.id !== S.you.clientId ? twoStepButton('Supprimer', () => run(() => api('/api/session', {
        method: 'DELETE', body: { clientId: c.id },
      })), { key: `delete-client.${c.id}`, class: 'btn-danger', confirmLabel: 'Confirmer ?' }) : null));
  }
  card.append(list);
  if (!S.you.isMaster) {
    if (!pub.masterClientId) {
      card.append(h('button', {
        class: 'btn', type: 'button',
        onclick: () => runAction('masterClaim', () => api('/api/master/claim', { method: 'POST' })),
        disabled: busy('masterClaim'),
      }, 'Devenir l’écran maître'));
    } else {
      const master = pub.clients.find((c) => c.id === pub.masterClientId);
      card.append(h('p', { class: 'note' }, `L’écran maître est ${master ? master.name : 'un autre écran'}.`));
    }
  }
  return card;
}

function renderPrivateCard() {
  const view = activeView();
  const shared = S.public.settings.sharedScreenMode && S.you.isMaster;
  const card = h('section', { class: 'card private-card' },
    h('h2', {}, shared ? `Profil actif : ${view && view.playerName ? view.playerName : '—'}` : 'Votre rôle'));
  if (shared) {
    const row = h('div', { class: 'chip-row' });
    for (const v of (S.you.sharedPlayers || [])) {
      const p = playerById(v.playerId);
      row.append(h('button', {
        class: `chip chip-btn ${v.playerId === activeProfileId ? 'chip-active' : ''}`,
        type: 'button',
        onclick: () => { activeProfileId = v.playerId; resetUiSelections(); render(); },
      }, `${v.playerName || '?'}${p && !p.alive ? ' †' : ''}`));
    }
    card.append(row, h('p', { class: 'note' }, 'Mode passe-téléphone : sélectionnez le profil, montrez son rôle puis passez l’appareil. Les actions partent pour ce profil.'));
  }
  if (!view || !view.playerId) {
    card.append(emptyState(S.public.phase === 'lobby'
      ? 'Revendiquez un profil dans le salon pour recevoir un rôle.'
      : 'Spectateur : aucun profil associé à cet écran.'));
    return card;
  }
  if (!view.role) {
    card.append(emptyState('Les rôles seront distribués au lancement de la partie.'));
    return card;
  }
  const role = view.role;
  const roleCard = h('article', { class: 'role-card role-card-lg' });
  roleCard.style.setProperty('--accent', role.accent || '#c98b4b');
  roleCard.append(
    roleIcon(role.id),
    h('h3', {}, role.name),
    h('span', { class: `chip ${role.team === 'loups' ? 'chip-wolf' : 'chip-amber'}` }, role.team === 'loups' ? 'Clan des loups' : 'Village'),
    h('p', { class: 'role-desc' }, role.description),
    h('p', { class: 'role-rule' }, role.rule));
  card.append(roleCard);
  if (view.originalRole && view.originalRole.id !== role.id) {
    card.append(h('p', { class: 'note' }, `Rôle initial : ${view.originalRole.name} (cartes échangées par le Voleur).`));
  }
  if (view.loverIds && view.loverIds.length) {
    card.append(h('p', { class: 'note' }, `💘 Amoureux : ${view.loverIds.map(playerName).join(', ')} — si l’un de vous meurt, l’autre meurt aussi.`));
  }
  if (view.wolfAllyIds && view.wolfAllyIds.length) {
    const allies = view.wolfAllyIds.filter((id) => id !== view.playerId).map(playerName);
    card.append(h('p', { class: 'note' }, `🐺 Meute : ${allies.length ? allies.join(', ') : 'vous êtes le seul loup'}.`));
  }
  if (view.potions) {
    card.append(h('div', { class: 'badges' },
      h('span', { class: `chip ${view.potions.heal ? 'chip-amber' : ''}` }, `Guérison : ${view.potions.heal ? 'disponible' : 'utilisée'}`),
      h('span', { class: `chip ${view.potions.poison ? 'chip-wolf' : ''}` }, `Poison : ${view.potions.poison ? 'disponible' : 'utilisé'}`)));
  }
  if (view.voteTargetId) {
    card.append(h('p', { class: 'note' }, `Votre vote : ${playerName(view.voteTargetId)}.`));
  }
  if (view.notes && view.notes.length) {
    const ul = h('ul', {});
    for (const n of view.notes) ul.append(h('li', {}, h('span', { class: 'chip' }, `J${n.day}`), ' ', n.text));
    card.append(h('div', { class: 'notes' }, h('h3', {}, 'Notes privées'), ul));
  }
  return card;
}

function renderBanner() {
  const pub = S.public;
  const banner = h('section', { class: 'card banner' },
    h('h2', {}, PHASE_LABEL[pub.phase] + (pub.day ? ` · Jour ${pub.day}` : '')));
  if (pub.phase === 'night' && pub.night) {
    banner.append(h('p', { class: 'note' }, `Nuit ${pub.night.number} — ${STEP_LABEL[pub.night.step] || pub.night.step}`));
  }
  if (pub.lastNightDeadIds && pub.lastNightDeadIds.length && ['day', 'vote', 'reveal', 'hunter', 'succession'].includes(pub.phase)) {
    const names = pub.lastNightDeadIds.map(playerName).join(', ');
    banner.append(h('p', { class: 'note note-wolf' },
      `Cette nuit : ${names} ${pub.lastNightDeadIds.length > 1 ? 'ont été découverts sans vie' : 'a été découvert sans vie'}.`));
  }
  if (pub.phase === 'game_over' && pub.winner) {
    banner.append(h('p', { class: 'winner' }, WINNER_LABEL[pub.winner] || pub.winner));
  }
  return banner;
}

function renderActionPanel() {
  if (activeView()?.hunterPending) return renderHunterPanel();
  switch (S.public.phase) {
    case 'mayor': return renderMayorPanel();
    case 'night': return renderNightPanel();
    case 'day': return renderDayPanel();
    case 'vote': return renderVotePanel();
    case 'reveal': return renderRevealPanel();
    case 'hunter': return renderHunterPanel();
    case 'succession': return renderSuccessionPanel();
    case 'waiting': return renderWaitingPanel();
    case 'game_over': return renderGameOverPanel();
    default: return null;
  }
}

function sendNightAction(action) {
  const key = action.type === 'spy' ? null : playerActionKey(`night.${action.type}`);
  return runAction(key, () => api('/api/actions/night', { method: 'POST', body: { action, ...actorParams() } }));
}

function livingOthers(view, { excludeIds = [] } = {}) {
  const excluded = new Set([view.playerId, ...excludeIds]);
  return S.public.players.filter((p) => p.alive && !excluded.has(p.id));
}

function renderMayorPanel() {
  const pub = S.public;
  const view = activeView();
  const card = h('section', { class: 'card' }, h('h2', {}, `Élection du maire · tour ${pub.mayorRound}`));
  card.append(h('p', {}, 'Avant la première nuit, choisissez un autre joueur pour représenter le village. Le maire est un statut élu, pas une carte de rôle.'));
  if (!view || !view.playerId) {
    card.append(emptyState('Associez un profil pour voter.'));
    return card;
  }
  const me = playerById(view.playerId);
  if (!me || !me.alive) {
    card.append(emptyState('Ce profil ne peut pas voter.'));
    return card;
  }
  if (view.voteTargetId) {
    card.append(h('p', { class: 'note' }, `Votre vote : ${playerName(view.voteTargetId)}. Vous pouvez le changer avant le dépouillement.`));
  }
  const candidates = pub.players.filter((player) => player.alive
    && player.id !== view.playerId
    && (pub.mayorRound === 1 || pub.mayorCandidateIds.includes(player.id)));
  card.append(pickGrid(candidates, view.voteTargetId, (id) => {
    runAction(playerActionKey('mayorVote'), () => api('/api/actions/mayor', { method: 'POST', body: { targetId: id, ...actorParams() } }));
  }));
  if (pub.mayorResults.length) {
    const history = h('ul', { class: 'vote-list' });
    for (const result of pub.mayorResults) {
      const winner = result.mayorId ? playerName(result.mayorId) : 'Égalité';
      const counts = Object.entries(result.voteCounts || {}).sort((a, b) => b[1] - a[1]);
      const total = counts.reduce((sum, [, count]) => sum + count, 0);
      const counters = h('div', { class: 'chip-row' });
      for (const [candidateId, count] of counts) {
        counters.append(h('span', { class: 'chip' }, `${playerName(candidateId)} : ${count}`));
      }
      history.append(h('li', {}, h('strong', {}, `Tour ${result.round} — ${winner}`), ` · ${total} bulletin(s)`, counters));
    }
    card.append(h('h3', {}, 'Tours précédents'), history);
  }
  return card;
}

function renderNightPanel() {
  const pub = S.public;
  const view = activeView();
  const step = pub.night ? pub.night.step : null;
  const card = h('section', { class: 'card' },
    h('h2', {}, `Nuit ${pub.night ? pub.night.number : pub.day} · ${STEP_LABEL[step] || ''}`));
  if (!view || !view.playerId) {
    card.append(emptyState('Associez un profil pour agir pendant la nuit.'));
    return card;
  }
  const me = playerById(view.playerId);
  if (!me || !me.alive) {
    card.append(emptyState('Votre profil est éliminé : vous observez la nuit en silence.'));
    return card;
  }
  const roleId = view.role ? view.role.id : null;
  if ((view.actionSubmitted || view.actionSkipped) && roleId !== 'petite_fille') {
    card.append(emptyState(view.actionSkipped ? 'Action passée par le maître. En attente de la suite…' : 'Action enregistrée. En attente des autres joueurs…'));
    if (roleId === 'loup' && (view.wolfVotes || []).length) {
      const ul = h('ul', { class: 'vote-list' });
      for (const vote of view.wolfVotes) ul.append(h('li', {}, `${vote.voterName} → ${vote.targetName}`));
      card.append(h('h3', {}, 'Votes de la meute'), ul);
    }
    return card;
  }

  if (step === 'thief') {
    const extras = view.extraCards || [];
    if (extras.length) {
      const forcedWolf = extras.length === 2 && extras.every((role) => role.id === 'loup');
      card.append(h('p', {}, `Votre carte : `, h('strong', {}, view.role ? view.role.name : '—'), '. Cartes écartées :'));
      if (forcedWolf) card.append(h('p', { class: 'note note-wolf' }, 'Les deux cartes écartées sont des Loups-Garous : vous devez échanger votre carte contre l’une d’elles.'));
      const row = h('div', { class: 'pick-grid' });
      extras.forEach((r, index) => {
        const btn = h('button', {
          class: `pick role-pick ${ui.thiefPick === index ? 'pick-selected' : ''}`,
          type: 'button',
          onclick: () => { ui.thiefPick = index; render(); },
        }, h('span', { class: 'pick-role-icon', html: ROLE_SVG[r.id] || '' }), h('span', { class: 'pick-name' }, r.name));
        btn.style.setProperty('--accent', r.accent || '#c98b4b');
        row.append(btn);
      });
      card.append(row, h('div', { class: 'btn-row' },
        forcedWolf ? null : h('button', { class: 'btn', type: 'button', onclick: () => sendNightAction({ type: 'thief', keep: true, extraIndex: null }) }, 'Garder mon rôle de Voleur'),
        h('button', {
          class: 'btn btn-primary', type: 'button', disabled: ui.thiefPick === null,
          onclick: () => sendNightAction({ type: 'thief', keep: false, extraIndex: ui.thiefPick }),
        }, 'Échanger contre la carte choisie')));
    } else {
      card.append(emptyState(STEP_WAIT.thief));
    }
    return card;
  }

  if (step === 'cupid') {
    if (roleId === 'cupidon' && pub.night && pub.night.number === 1) {
      card.append(h('p', {}, 'Choisissez ', h('strong', {}, 'deux joueurs'), ' à lier pour toujours (vous pouvez vous inclure).'));
      card.append(pickGrid(pub.players.filter((p) => p.alive), null, (id) => {
        if (ui.cupidPick.includes(id)) ui.cupidPick = ui.cupidPick.filter((x) => x !== id);
        else if (ui.cupidPick.length < 2) ui.cupidPick = [...ui.cupidPick, id];
        else toast('Deux amoureux maximum : retirez un choix d’abord.', 'info');
        render();
      }, { multi: true, selectedIds: ui.cupidPick }));
      card.append(h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn-primary', type: 'button', disabled: ui.cupidPick.length !== 2,
          onclick: () => sendNightAction({ type: 'cupid', loverIds: [ui.cupidPick[0], ui.cupidPick[1]] }),
        }, 'Lier ces deux amoureux')));
    } else {
      card.append(emptyState(STEP_WAIT.cupid));
    }
    return card;
  }

  if (step === 'salvateur') {
    if (roleId === 'salvateur') {
      const previousTargetId = view.salvateurPreviousTargetId || null;
      const targets = pub.players.filter((player) => player.alive && player.id !== previousTargetId);
      card.append(h('p', {}, 'Choisissez un joueur vivant à protéger cette nuit, y compris vous-même.'));
      if (previousTargetId) {
        card.append(h('p', { class: 'note' }, `${playerName(previousTargetId)} était votre cible la nuit précédente : ce joueur est exclu ce soir.`));
      }
      card.append(pickGrid(targets, ui.salvateurTarget, (id) => { ui.salvateurTarget = id; render(); }));
      card.append(h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn-primary', type: 'button', disabled: !ui.salvateurTarget,
          onclick: () => sendNightAction({ type: 'salvateur', targetId: ui.salvateurTarget }),
        }, 'Protéger cette personne')));
    } else {
      card.append(emptyState(STEP_WAIT.salvateur));
    }
    return card;
  }

  if (step === 'loups') {
    if (roleId === 'loup') {
      const allies = view.wolfAllyIds || [];
      const targets = livingOthers(view, { excludeIds: allies });
      card.append(h('p', {}, 'La meute choisit sa victime. Votez pour un villageois vivant.'));
      card.append(pickGrid(targets, ui.wolfTarget, (id) => { ui.wolfTarget = id; render(); }));
      card.append(h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn-wolf', type: 'button', disabled: !ui.wolfTarget,
          onclick: () => sendNightAction({ type: 'wolf', targetId: ui.wolfTarget }),
        }, 'Voter pour cette cible')));
      if ((view.wolfVotes || []).length) {
        const ul = h('ul', { class: 'vote-list' });
        for (const v of view.wolfVotes) ul.append(h('li', {}, `${v.voterName} → ${v.targetName}`));
        card.append(h('h3', {}, 'Votes de la meute'), ul);
      }
    } else if (roleId === 'petite_fille') {
      card.append(h('p', {}, 'Vous pouvez ouvrir les yeux quand vous voulez pendant le vote des loups. Il n’y a ni suspect à désigner ni mort liée à l’espionnage.'));
      card.append(h('p', { class: 'note' }, `Yeux actuellement ${view.spyEnabled ? 'ouverts' : 'fermés'}.`));
      card.append(h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => sendNightAction({ type: 'spy', enabled: true }) }, 'Ouvrir les yeux'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => sendNightAction({ type: 'spy', enabled: false }) }, 'Fermer les yeux')));
      if (view.spyEnabled && view.wolfVotes.length) {
        const live = h('ul', { class: 'vote-list' });
        for (const vote of view.wolfVotes) live.append(h('li', {}, `${vote.voterName} → ${vote.targetName}`));
        card.append(h('h3', {}, 'Observation en direct'), live);
      }
      if (view.spyObservations.length) {
        const history = h('ul', { class: 'vote-list' });
        for (const observation of view.spyObservations) {
          history.append(h('li', {}, `Nuit ${observation.night} : ${playerName(observation.voterId)} → ${playerName(observation.targetId)}`));
        }
        card.append(h('h3', {}, 'Déjà observé'), history);
      }
    } else {
      card.append(emptyState(STEP_WAIT.loups));
    }
    return card;
  }

  if (step === 'voyante') {
    if (roleId === 'voyante') {
      card.append(h('p', {}, 'Choisissez un joueur dont vous découvrirez secrètement le rôle. La réponse apparaîtra dans vos notes privées.'));
      card.append(pickGrid(livingOthers(view), ui.seerTarget, (id) => { ui.seerTarget = id; render(); }));
      card.append(h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn-primary', type: 'button', disabled: !ui.seerTarget,
          onclick: () => sendNightAction({ type: 'seer', targetId: ui.seerTarget }),
        }, 'Découvrir ce rôle')));
    } else {
      card.append(emptyState(STEP_WAIT.voyante));
    }
    return card;
  }

  if (step === 'sorciere') {
    if (roleId === 'sorciere') {
      const potions = view.potions || { heal: false, poison: false };
      const victims = (view.witchVictimIds || []).map(playerById).filter(Boolean);
      card.append(h('p', {}, 'Vos fioles : ',
        h('span', { class: `chip ${potions.heal ? 'chip-amber' : ''}` }, `Guérison ${potions.heal ? 'pleine' : 'vide'}`), ' ',
        h('span', { class: `chip ${potions.poison ? 'chip-wolf' : ''}` }, `Poison ${potions.poison ? 'plein' : 'vide'}`)));
      if (victims.length && potions.heal) {
        card.append(h('h3', {}, 'Guérir une victime de la nuit'));
        card.append(pickGrid(victims, ui.witchHeal, (id) => {
          ui.witchHeal = ui.witchHeal === id ? null : id;
          if (ui.witchHeal === ui.witchPoison) ui.witchPoison = null;
          render();
        }));
      } else if (victims.length) {
        card.append(h('p', { class: 'note' }, `Victimes de la nuit : ${victims.map((p) => p.name).join(', ')}. Votre potion de guérison est déjà utilisée.`));
      } else {
        card.append(h('p', { class: 'note' }, 'Personne ne doit mourir cette nuit… pour l’instant.'));
      }
      if (potions.poison) {
        card.append(h('h3', {}, 'Empoisonner (facultatif)'));
        card.append(pickGrid(livingOthers(view, { excludeIds: ui.witchHeal ? [ui.witchHeal] : [] }), ui.witchPoison, (id) => {
          ui.witchPoison = ui.witchPoison === id ? null : id;
          render();
        }));
      }
      card.append(h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn-primary', type: 'button',
          onclick: () => sendNightAction({
            type: 'witch',
            healTargetId: potions.heal ? (ui.witchHeal || null) : null,
            poisonTargetId: potions.poison && ui.witchPoison !== ui.witchHeal ? ui.witchPoison : null,
          }),
        }, 'Appliquer mes choix'),
        h('button', {
          class: 'btn btn-ghost', type: 'button',
          onclick: () => sendNightAction({ type: 'witch', healTargetId: null, poisonTargetId: null }),
        }, 'Ne rien faire')));
    } else {
      card.append(emptyState(STEP_WAIT.sorciere));
    }
    return card;
  }

  card.append(emptyState('La nuit avance…'));
  return card;
}

function renderDayPanel() {
  const card = h('section', { class: 'card' }, h('h2', {}, 'Le jour se lève'));
  card.append(h('p', {}, 'Le village délibère. Observez, écoutez, accusez… L’écran maître ouvrira le vote lorsque les discussions s’apaisent.'));
  return card;
}

function renderVotePanel() {
  const pub = S.public;
  const view = activeView();
  const card = h('section', { class: 'card' }, h('h2', {}, 'Vote du village'));
  if (!view || !view.playerId) {
    card.append(emptyState('Associez un profil pour voter.'));
    return card;
  }
  const me = playerById(view.playerId);
  if (!me || !me.alive) {
    card.append(emptyState('Les morts ne votent plus.'));
    return card;
  }
  const revote = pub.villageTieCandidateIds.length > 0;
  if (revote) card.append(h('p', {}, 'Égalité : second vote uniquement entre les joueurs ex æquo. Une nouvelle égalité n’élimine personne.'));
  const mayor = playerById(pub.mayorId);
  if (mayor && mayor.alive) card.append(h('p', { class: 'note' }, `Le vote de ${mayor.name}, maire, compte double${revote ? ', sans départager une nouvelle égalité' : ' et départage les égalités s’il vote pour un ex æquo'}.`));
  if (view.voteTargetId) {
    card.append(h('p', { class: 'note' }, `Votre vote : `, h('strong', {}, playerName(view.voteTargetId)), '. Vous pouvez le changer tant que le dépouillement n’a pas eu lieu.'));
  }
  const targets = revote
    ? pub.villageTieCandidateIds.map(playerById).filter((player) => player && player.alive && player.id !== view.playerId)
    : livingOthers(view);
  const grid = h('div', { class: 'pick-grid' });
  for (const p of targets) {
    grid.append(h('button', {
      class: `pick ${view.voteTargetId === p.id ? 'pick-selected' : ''}`,
      type: 'button',
      onclick: () => runAction(playerActionKey('vote'), () => api('/api/actions/vote', { method: 'POST', body: { targetId: p.id, ...actorParams() } })),
    }, avatarOf(p), h('span', { class: 'pick-name' }, p.name), p.hasVoted ? h('span', { class: 'chip chip-amber' }, 'a voté') : null));
  }
  card.append(grid);
  return card;
}

function renderRevealPanel() {
  const pub = S.public;
  const card = h('section', { class: 'card' }, h('h2', {}, 'Résultat du vote'));
  const result = pub.lastVoteResult;
  if (!result) {
    card.append(emptyState('En attente du dépouillement…'));
    return card;
  }
  const eliminated = result.eliminatedId ? playerById(result.eliminatedId) : null;
  if (result.global) {
    card.append(h('p', {}, eliminated
      ? `Le vote global désigne ${eliminated.name}.`
      : 'Le vote global ne désigne personne. Personne ne quitte le village aujourd’hui.'));
  } else if (!result.eliminatedId) {
    card.append(h('p', {}, result.tie ? 'Égalité des voix : personne ne quitte le village aujourd’hui.' : 'Aucune majorité : personne ne quitte le village aujourd’hui.'));
  } else {
    card.append(h('p', {}, h('strong', {}, eliminated ? eliminated.name : 'Un joueur'), ' a été désigné par le village.'));
  }
  if (result.tieBrokenByMayor) card.append(h('p', { class: 'note' }, 'Le vote du maire a départagé les ex æquo.'));
  if (eliminated && eliminated.revealedRole) {
    card.append(h('p', { class: 'note' }, `Son rôle est révélé : `, h('strong', {}, eliminated.revealedRole.name), '.'));
  }
  const additionalDeaths = (result.deadIds || []).filter((id) => id !== result.eliminatedId);
  if (additionalDeaths.length) {
    card.append(h('p', { class: 'note note-wolf' }, ` Autres éliminations : ${additionalDeaths.map(playerName).join(', ')}.`));
  }
  return card;
}

function renderWaitingPanel() {
  return h('section', { class: 'card' },
    h('h2', {}, 'Résolution en cours'),
    h('p', {}, 'Une action doit encore être résolue avant que le village ne continue.'));
}

function renderHunterPanel() {
  const pub = S.public;
  const view = activeView();
  const card = h('section', { class: 'card' }, h('h2', {}, 'La dernière balle du Chasseur'));
  if (!view || !view.playerId || !view.hunterPending) {
    const names = pub.pendingHunters.map(playerName).filter((name) => name !== '—');
    card.append(emptyState('Un Chasseur doit accomplir sa vengeance…' + (names.length ? ` (${names.join(', ')})` : '')));
    return card;
  }
  card.append(h('p', {}, 'En mourant, vous devez emmener quelqu’un avec vous. Choisissez un joueur vivant : votre tir est obligatoire.'));
  const grid = h('div', { class: 'pick-grid' });
  for (const p of livingOthers(view)) {
    grid.append(h('button', {
      class: 'pick', type: 'button',
      onclick: () => runAction(playerActionKey('hunter'), () => api('/api/actions/hunter', { method: 'POST', body: { targetId: p.id, ...actorParams() } })),
    }, avatarOf(p), h('span', { class: 'pick-name' }, p.name)));
  }
  card.append(grid);
  return card;
}

function renderSuccessionPanel() {
  const pub = S.public;
  const view = activeView();
  const card = h('section', { class: 'card' }, h('h2', {}, 'Succession du maire'));
  if (!view || !view.mayorSuccessionPending) {
    card.append(emptyState(`${playerName(pub.pendingMayorSuccessorId)} doit désigner son successeur…`));
    return card;
  }
  card.append(h('p', {}, 'Dans votre dernier souffle, choisissez le joueur qui reprendra le statut de maire. Le successeur doit être vivant.'));
  card.append(pickGrid(livingOthers(view), null, (id) => {
    runAction(playerActionKey('mayorSuccession'), () => api('/api/actions/mayor-succession', { method: 'POST', body: { targetId: id, ...actorParams() } }));
  }));
  return card;
}

function renderGameOverPanel() {
  const pub = S.public;
  const card = h('section', { class: 'card' }, h('h2', {}, 'Les rôles de la partie'));
  const list = h('ul', { class: 'vote-list' });
  for (const p of pub.players) {
    list.append(h('li', {},
      h('strong', {}, p.name), ' — ',
      p.revealedRole ? p.revealedRole.name : 'rôle inconnu',
      p.alive ? ' (vivant)' : ' (mort)'));
  }
  card.append(list);
  return card;
}

function renderPlayersCard() {
  const pub = S.public;
  const living = pub.players.filter((p) => p.alive).length;
  const card = h('section', { class: 'card' }, h('h2', {}, `Village (${living} vivant(s) / ${pub.players.length})`));
  const voteCounts = {};
  if (pub.lastVoteResult && ['reveal', 'succession'].includes(pub.phase)) {
    Object.assign(voteCounts, pub.lastVoteResult.voteCounts);
  }
  const grid = h('div', { class: 'players-grid' });
  for (const p of pub.players) {
    const el = h('article', {
      class: `player-card ${p.alive ? '' : 'player-dead'} ${S.you.playerId === p.id ? 'player-you' : ''}`,
    });
    el.append(avatarOf(p, 'player'), h('h3', { class: 'player-name' }, p.name));
    const badges = h('div', { class: 'badges' });
    if (!p.alive) badges.append(h('span', { class: 'chip chip-wolf' }, 'Éliminé'));
    if (p.claimed && !p.connected) badges.append(h('span', { class: 'chip' }, 'Hors ligne'));
    if (p.hasVoted) badges.append(h('span', { class: 'chip chip-amber' }, 'A voté'));
    if (p.isMayor) badges.append(h('span', { class: 'chip chip-amber' }, 'Maire'));
    if (p.revealedRole) badges.append(h('span', { class: 'chip chip-role' }, p.revealedRole.name));
    if (voteCounts[p.id]) badges.append(h('span', { class: 'chip' }, `${voteCounts[p.id]} vote(s)`));
    if (S.you.playerId === p.id) badges.append(h('span', { class: 'chip chip-amber' }, 'Vous'));
    el.append(badges);
    grid.append(el);
  }
  card.append(grid);
  return card;
}

function renderNarrativeCard() {
  const items = S.public.narrative || [];
  const card = h('section', { class: 'card narrative-card' }, h('h2', {}, 'Chronique du village'));
  if (!items.length) {
    narrativeScroll = 0;
    narrativeAtBottom = true;
    card.append(emptyState('La chronique s’écrira au fil de la partie.'));
    return card;
  }
  const list = h('ol', { class: 'narrative-list' });
  list.addEventListener('scroll', () => {
    narrativeScroll = list.scrollTop;
    narrativeAtBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  });
  for (const item of items) {
    list.append(h('li', { class: 'narrative-item' },
      h('div', { class: 'narrative-meta' },
        h('span', { class: 'chip' }, `J${item.day}`),
        h('span', { class: 'chip' }, PHASE_LABEL[item.phase] || item.phase),
        h('span', { class: 'narrative-time' }, fmtTime(item.createdAt))),
      h('p', {}, item.text)));
  }
  card.append(list);
  requestAnimationFrame(() => {
    list.scrollTop = narrativeAtBottom ? list.scrollHeight : narrativeScroll;
  });
  return card;
}

function advanceLabel(pub) {
  switch (pub.phase) {
    case 'mayor': return 'Forcer l’élection du maire';
    case 'night': {
      const labels = { thief: 'Voleur : passer les actions manquantes', cupid: 'Cupidon : passer les actions manquantes', salvateur: 'Salvateur : passer les actions manquantes', loups: 'Loups : passer les actions manquantes', voyante: 'Voyante : passer les actions manquantes', sorciere: 'Sorcière : clore les actions manquantes' };
      return labels[pub.night ? pub.night.step : ''] || 'Avancer';
    }
    case 'day': return 'Ouvrir le vote';
    case 'vote': return pub.villageTieCandidateIds.length ? 'Second vote en cours' : 'Forcer le dépouillement';
    case 'succession': return 'Passer la succession du maire';
    case 'reveal': return 'Lancer la nuit suivante';
    case 'hunter': return 'En attente du tir du Chasseur';
    default: return 'Avancer';
  }
}

function masterWolfTieRow() {
  const targets = S.you.wolfTieTargets || [];
  if (!targets.length) return null;
  const row = h('div', { class: 'btn-row' });
  for (const target of targets) {
    row.append(h('button', {
      class: 'btn btn-wolf', type: 'button',
      onclick: () => runAction(`wolfTie.${target.targetId}`, () => api('/api/master/wolf-tie', { method: 'POST', body: { targetId: target.targetId } })),
      disabled: busy(`wolfTie.${target.targetId}`),
    }, `Trancher : ${target.targetName}`));
  }
  return row;
}

function renderAudioPanel() {
  const wrap = h('div', { class: 'audio-panel' }, h('h3', {}, 'Narration audio'));
  const queue = S.you.audioQueue || [];
  if (!audioState.unlocked) {
    wrap.append(h('p', { class: 'note' }, 'Le son est coupé. Activez-le pour lire la narration à voix haute sur cet écran (réservé au maître).'));
    wrap.append(h('button', {
      class: 'btn btn-primary', type: 'button',
      onclick: () => {
        unlockDeviceAudio();
        audioState.unlocked = true;
        toast('Son activé : la narration sera lue sur cet écran.', 'info');
        render();
        maybeProcessAudio();
      },
    }, 'Activer le son'));
  } else {
    wrap.append(h('p', { class: 'note' }, 'Son activé. Les textes sont lus dans l’ordre ; sans audio Mistral, la voix française de l’appareil prend le relais.'));
  }
  if (queue.length) {
    const labels = { pending: 'en préparation', ready: 'audio prêt', error: 'erreur audio — voix de secours', disabled: 'voix de secours' };
    const ul = h('ul', { class: 'audio-queue' });
    for (const item of queue) {
      ul.append(h('li', {},
        h('span', { class: `chip ${item.status === 'ready' ? 'chip-amber' : ''}` }, labels[item.status] || item.status), ' ',
        item.text));
    }
    wrap.append(ul);
  } else {
    wrap.append(h('p', { class: 'note' }, 'File audio vide.'));
  }
  return wrap;
}

function renderGlobalVotePanel(pub) {
  const selected = ui.globalVoteTarget;
  const selectedName = selected === 'none' ? 'personne' : selected ? playerName(selected) : null;
  const choose = (value) => {
    ui.globalVoteTarget = value;
    ui.globalVoteChoiceMade = true;
    disarmConfirmation('masterGlobalVote');
    render();
  };
  const wrap = h('div', {},
    h('h3', {}, 'Vote global de table'),
    h('p', { class: 'note' }, `${pub.ballotCount} bulletin(s) individuel(s) reçu(s). Vous pouvez aussi annoncer le résultat décidé autour de la table.`));
  wrap.append(pickGrid(pub.players.filter((player) => player.alive), selected, choose));
  wrap.append(h('div', { class: 'btn-row' },
    h('button', {
      class: `btn ${selected === 'none' ? 'btn-primary' : 'btn-ghost'}`,
      type: 'button', onclick: () => choose('none'),
    }, 'Personne'),
    twoStepButton('Annoncer le résultat global', () => {
      const targetId = selected === 'none' ? null : selected;
      ui.globalVoteTarget = null;
      ui.globalVoteChoiceMade = false;
      return runAction('masterGlobalVote', () => api('/api/master/global-vote', { method: 'POST', body: { targetId } }));
    }, {
      key: 'masterGlobalVote', class: 'btn-primary', disabled: !ui.globalVoteChoiceMade || busy('masterGlobalVote'),
      confirmLabel: `Confirmer : ${selectedName || 'choix invalide'} (${pub.ballotCount} bulletin(s))`,
    })));
  return wrap;
}

function renderMasterPanel() {
  if (!S || !S.you.isMaster) return null;
  const pub = S.public;
  const card = h('section', { class: 'card master-card' },
    h('h2', {}, 'Console du maître'),
    h('p', { class: 'note' }, 'Ces contrôles n’apparaissent que sur votre écran.'));

  const controls = h('div', { class: 'btn-row' });
  if (pub.phase === 'lobby') {
    const checks = lobbyChecks(pub);
    const ok = checks.every((c) => c.ok);
    controls.append(h('button', {
      class: 'btn btn-primary', type: 'button', disabled: !ok || busy('masterStart'),
      onclick: () => runAction('masterStart', () => api('/api/master/start', { method: 'POST' })),
    }, 'Distribuer les rôles et élire le maire'));
    card.append(controls);
    if (!ok) {
      const ul = h('ul', { class: 'checklist' });
      for (const c of checks.filter((x) => !x.ok)) ul.append(h('li', { class: 'check-ko' }, `✗ ${c.label}`));
      card.append(h('p', { class: 'note' }, 'Pour lancer :'), ul);
    }
  } else if (S.you.masterActionPending && !['hunter', 'waiting'].includes(pub.phase)) {
    controls.append(h('button', {
      class: 'btn btn-primary', type: 'button', disabled: busy('masterAdvance'),
      onclick: () => runAction('masterAdvance', () => api('/api/master/advance', { method: 'POST' })),
    }, advanceLabel(pub)));
    card.append(controls);
  } else if (['mayor', 'night', 'day', 'vote', 'reveal', 'hunter', 'succession'].includes(pub.phase)) {
    if (pub.phase === 'mayor') {
      controls.append(twoStepButton(advanceLabel(pub), () => runAction('masterAdvance', () => api('/api/master/advance', { method: 'POST' })), {
        key: 'master.mayorAdvance', class: 'btn-primary', disabled: busy('masterAdvance'),
        confirmLabel: `Confirmer avec ${pub.ballotCount} bulletin(s)`,
      }));
    } else if (pub.phase === 'vote') {
      controls.append(twoStepButton(advanceLabel(pub), () => runAction('masterAdvance', () => api('/api/master/advance', { method: 'POST' })), {
        key: 'master.voteAdvance', class: 'btn-primary',
        disabled: busy('masterAdvance') || pub.villageTieCandidateIds.length > 0,
        confirmLabel: `Confirmer avec ${pub.ballotCount} bulletin(s)`,
      }));
    } else {
      controls.append(h('button', {
        class: 'btn btn-primary', type: 'button', disabled: busy('masterAdvance') || pub.phase === 'hunter',
        onclick: () => runAction('masterAdvance', () => api('/api/master/advance', { method: 'POST' })),
      }, advanceLabel(pub)));
    }
    card.append(controls);
  }

  if (pub.phase === 'vote' && pub.villageTieCandidateIds.length) {
    card.append(h('p', { class: 'note' }, 'Si le second vote est bloqué, vous pouvez le clore sans élimination.'));
    card.append(twoStepButton('Clore le second vote sans élimination', () => runAction('masterTieSkip', () => api('/api/master/village-tie-skip', { method: 'POST' })), {
      key: 'master.villageTieSkip', class: 'btn-danger', disabled: busy('masterTieSkip'),
      confirmLabel: 'Confirmer : aucune élimination',
    }));
  }

  const tieRow = masterWolfTieRow();
  if (tieRow) {
    card.append(h('h3', {}, 'Départage de la meute'),
      h('p', { class: 'note' }, 'Les loups sont divisés : choisissez la cible retenue.'),
      tieRow);
  }

  if (pub.phase === 'vote' && pub.villageTieCandidateIds.length === 0) {
    card.append(renderGlobalVotePanel(pub));
  }

  card.append(h('h3', {}, 'Transmission & réinitialisation'));
  const select = h('select', { class: 'input', 'aria-label': 'Écran destinataire du rôle de maître', dataset: { focusKey: 'master.transfer-target' } },
    h('option', { value: '' }, '— Choisir un écran —'));
  for (const c of pub.clients) {
    if (c.isMaster || (pub.phase !== 'lobby' && !c.connected)) continue;
    select.append(h('option', { value: c.id }, `${c.name}${c.connected ? '' : ' (hors ligne)'}`));
  }
  select.value = ui.form.transferTo || '';
  select.addEventListener('change', () => {
    ui.form.transferTo = select.value;
    render();
  });
  card.append(h('div', { class: 'btn-row' },
    select,
    h('button', {
      class: 'btn', type: 'button', disabled: !ui.form.transferTo || busy('masterTransfer'),
      onclick: () => runAction('masterTransfer', () => api('/api/master/transfer', { method: 'POST', body: { clientId: ui.form.transferTo } })),
    }, 'Transférer le rôle de maître')));
  card.append(h('div', { class: 'btn-row' },
    twoStepButton('Réinitialiser la partie', () => runAction('masterRestart', () => api('/api/master/restart', { method: 'POST' })), {
      key: 'master.restart', class: 'btn-danger', disabled: busy('masterRestart'),
      confirmLabel: 'Confirmer la réinitialisation',
    })));

  card.append(renderAudioPanel());
  return card;
}

async function loadRoles() {
  try {
    const data = await api('/api/roles');
    if (data && Array.isArray(data.roles)) {
      for (const r of data.roles) {
        if (r && r.id) rolesMeta[r.id] = { ...ROLE_META[r.id], ...r };
      }
    }
  } catch {  }
}

function bindGlobalListeners() {
  const main = document.getElementById('main');
  main.addEventListener('input', (event) => {
    const target = /** @type {any} */ (event.target);
    const key = target && target.dataset ? target.dataset.model : null;
    if (key) ui.form[key] = target.value;
  });
  window.addEventListener('beforeunload', () => cleanupWs());
}

async function init() {
  const params = new URLSearchParams(location.search);
  roomCode = (params.get('room') || '').trim().toUpperCase();
  if (roomCode) ui.form.joinName = localStorage.getItem(`lg.name.${roomCode}`) || '';
  bindGlobalListeners();
  startPolling();
  await loadRoles();
  render();
  if (!roomCode) return;
  token = localStorage.getItem(`lg.token.${roomCode}`) || null;
  if (token) {
    try {
      const state = await api('/api/state');
      if (state && state.public && state.you) {
        applyState(state);
        setConn('idle');
        connectWs();
      }
    } catch (err) {
      if (err.status === 401) {
        purgeRoomTokens();
        token = null;
        toast('Session expirée : rejoignez le salon.', 'info');
      } else {
        toast('Serveur injoignable : nouvelle tentative en cours…', 'info');
      }
    }
  }
  render();
}
