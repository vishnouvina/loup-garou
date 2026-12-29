'use strict';
// @ts-check

const PHASE_LABEL = { lobby: 'Salon', mayor: 'Élection du maire', night: 'Nuit', day: 'Jour', vote: 'Vote', reveal: 'Révélation', hunter: 'Le Chasseur', waiting: 'Résolution en cours', game_over: 'Fin de partie' };
const MODEL_PATTERN = /^[a-zA-Z0-9._-]{1,80}$/;

let statusCache = null;
let joinUrl = '';
let restartArmed = false;
let restartTimer = null;
let pendingMaster = null;
let pendingMasterTimer = null;
let clientsSignature = '';
const dirtyFields = new Set();
let pendingRequests = 0;

/** @returns {any} */
function el(id) {
  return document.getElementById(id);
}

function toast(message, kind = 'error') {
  const box = el('toasts');
  const node = document.createElement('div');
  node.className = `toast toast-${kind}`;
  node.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  node.textContent = message;
  box.append(node);
  setTimeout(() => node.classList.add('toast-out'), 4200);
  setTimeout(() => node.remove(), 5200);
}

function syncBusyFlag() {
  const main = document.querySelector('main');
  if (main) main.setAttribute('aria-busy', pendingRequests ? 'true' : 'false');
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: unknown }} [options]
 * @returns {Promise<any>}
 */
async function hostApi(path, { method = 'GET', body } = {}) {
  pendingRequests += 1;
  syncBusyFlag();
  try {
    const headers = { 'X-Loup-Garou-Host': '1' };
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
  } finally {
    pendingRequests -= 1;
    syncBusyFlag();
  }
}

function setConn(online) {
  const dot = el('host-conn');
  dot.className = `conn-dot ${online ? 'online' : 'offline'}`;
  dot.textContent = online ? 'Console connectée' : 'Serveur injoignable';
}

function showBanner(message) {
  const banner = el('host-banner');
  if (!message) {
    banner.hidden = true;
    banner.textContent = '';
    return;
  }
  banner.hidden = false;
  banner.textContent = message;
}

function rerenderHost() {
  if (statusCache) renderStatus(statusCache);
}

function renderStatus(data) {
  statusCache = data;
  joinUrl = data.joinUrl || '';

  const qr = el('host-qr');
  if (data.qrDataUrl && qr.dataset.src !== data.qrDataUrl) {
    qr.src = data.qrDataUrl;
    qr.dataset.src = data.qrDataUrl;
  }
  el('host-room').textContent = data.roomCode || '----';
  el('host-url').textContent = joinUrl || '—';
  el('host-open').href = joinUrl || '#';
  el('host-phase').textContent = `${PHASE_LABEL[data.phase] || data.phase} · rév. ${data.revision}`;
  const summary = el('host-summary');
  if (summary) {
    summary.textContent = typeof data.players === 'number'
      ? `${data.players} profil(s) · paquet de ${data.deckSize} cartes`
      : '—';
  }

  const clients = (data.clients || []).map((client) => [
    client.id, client.name, client.connected, client.isMaster, client.playerName,
  ]);
  const signature = JSON.stringify([data.phase, data.masterClientId, pendingMaster, clients]);
  if (signature === clientsSignature) {
    renderKeyStatus(data);
    return;
  }
  clientsSignature = signature;
  renderClients(data);
  renderKeyStatus(data);
}

function renderClients(data) {
  const list = el('host-clients');
  list.replaceChildren();
  if (!data.clients || !data.clients.length) {
    const li = document.createElement('li');
    li.textContent = 'Aucun écran connecté pour l’instant. Partagez le QR code.';
    list.append(li);
  }
  for (const c of data.clients || []) {
    const li = document.createElement('li');

    const dot = document.createElement('span');
    dot.className = `conn-dot ${c.connected ? 'online' : 'offline'}`;
    dot.textContent = c.connected ? 'En ligne' : 'Hors ligne';

    const name = document.createElement('span');
    name.className = 'client-name';
    name.textContent = c.name;

    li.append(dot, name);

    if (c.isMaster) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-amber';
      chip.textContent = 'Maître';
      li.append(chip);
    }
    const profile = document.createElement('span');
    profile.className = 'note';
    profile.textContent = c.playerName ? `→ ${c.playerName}` : 'sans profil';
    li.append(profile);

    const removeMaster = c.isMaster && data.phase !== 'lobby';
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn-danger';
    deleteBtn.textContent = 'Supprimer';
    deleteBtn.disabled = removeMaster;
    deleteBtn.addEventListener('click', async () => {
      if (!window.confirm(`Supprimer l’écran ${c.name} ?`)) return;
      try {
        await hostApi('/api/host/session', { method: 'DELETE', body: { clientId: c.id } });
        toast('Écran supprimé.', 'success');
        poll();
      } catch (err) {
        toast(err.message);
      }
    });
    li.append(renderMasterButton(c, data), deleteBtn);
    list.append(li);
  }
}

function renderMasterButton(client, data) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn ${client.isMaster ? 'btn-ghost' : ''}`;
  if (client.isMaster) {
    const removeMaster = data.phase !== 'lobby';
    btn.disabled = removeMaster;
    btn.textContent = removeMaster ? 'Maître actif' : 'Retirer le maître';
    if (removeMaster) {
      btn.title = 'Le maître ne peut pas être retiré pendant une partie.';
      return btn;
    }
    btn.addEventListener('click', async () => {
      try {
        await hostApi('/api/host/master', { method: 'POST', body: { clientId: null } });
        toast('Rôle de maître retiré.', 'success');
        poll();
      } catch (err) {
        toast(err.message);
      }
    });
    return btn;
  }

  if (data.phase !== 'lobby' && !client.connected) {
    btn.disabled = true;
    btn.textContent = 'Hors ligne';
    btn.title = 'L’écran destinataire doit être connecté pendant une partie.';
    return btn;
  }

  const armed = pendingMaster === client.id;
  btn.textContent = armed ? 'Confirmer ?' : 'Définir maître';
  btn.addEventListener('click', async () => {
    if (!armed) {
      pendingMaster = client.id;
      clearTimeout(pendingMasterTimer);
      pendingMasterTimer = setTimeout(() => { pendingMaster = null; rerenderHost(); }, 4000);
      rerenderHost();
      return;
    }
    pendingMaster = null;
    clearTimeout(pendingMasterTimer);
    try {
      await hostApi('/api/host/master', { method: 'POST', body: { clientId: client.id } });
      toast(`${client.name} est maintenant l’écran maître.`, 'success');
      poll();
    } catch (err) {
      toast(err.message);
    }
  });
  return btn;
}

function renderKeyStatus(data) {
  el('host-key-status').textContent = data.hasApiKey
    ? 'Clé API configurée : la narration vocale en ligne est active.'
    : 'Aucune clé API : la narration utilisera la voix française de secours des écrans maître.';
  const errBox = el('host-narrator-error');
  if (data.narratorError) {
    errBox.hidden = false;
    errBox.textContent = `Dernière erreur du narrateur : ${data.narratorError}`;
  } else {
    errBox.hidden = true;
    errBox.textContent = '';
  }

  fillIfClean('set-llm', data.llmModel || '');
  fillIfClean('set-tts', data.ttsModel || '');
  fillIfClean('set-voice', data.ttsVoiceId || '');
  el('set-apikey').placeholder = data.hasApiKey
    ? 'Clé enregistrée — laisser vide pour la conserver'
    : 'Coller la clé API Mistral (jamais réaffichée)';
}

function fillIfClean(id, value) {
  const input = el(id);
  if (document.activeElement === input || dirtyFields.has(id)) return;
  input.value = value;
}

async function poll() {
  try {
    const data = await hostApi('/api/host/status');
    setConn(true);
    showBanner(data.recoveryWarning || '');
    renderStatus(data);
  } catch (err) {
    setConn(false);
    if (err.status === 403) {
      showBanner('Cette console est réservée au Mac qui héberge la partie (accès local uniquement).');
    } else if (!statusCache) {
      showBanner(`Serveur injoignable : ${err.message}`);
    }
  }
}

async function saveSettings(event) {
  event.preventDefault();
  const body = {};
  const fields = [['set-llm', 'llmModel'], ['set-tts', 'ttsModel'], ['set-voice', 'ttsVoiceId']];
  for (const [id, key] of fields) {
    const value = el(id).value.trim();
    if (value && !MODEL_PATTERN.test(value)) {
      toast('Paramètre invalide : lettres, chiffres, point, tiret ou underscore (80 caractères max).');
      return;
    }
    if (value) body[key] = value;
  }
  const apiKey = el('set-apikey').value;
  if (apiKey) body.apiKey = apiKey;
  try {
    const result = await hostApi('/api/host/settings', { method: 'POST', body });
    dirtyFields.clear();
    el('set-apikey').value = '';
    if (result) {
      el('host-key-status').textContent = result.hasApiKey
        ? 'Clé API configurée : la narration vocale en ligne est active.'
        : 'Aucune clé API : voix de secours uniquement.';
    }
    toast('Paramètres enregistrés.', 'success');
    poll();
  } catch (err) {
    toast(err.message);
  }
}

async function copyJoinUrl() {
  if (!joinUrl) return;
  try {
    await navigator.clipboard.writeText(joinUrl);
    toast('Lien copié dans le presse-papiers.', 'success');
  } catch {
    const area = document.createElement('textarea');
    area.value = joinUrl;
    document.body.append(area);
    area.select();
    try {
      document.execCommand('copy');
      toast('Lien copié dans le presse-papiers.', 'success');
    } catch {
      toast('Copie impossible : sélectionnez le lien manuellement.', 'info');
    }
    area.remove();
  }
}

function onRestartClick() {
  const btn = el('host-restart');
  if (!restartArmed) {
    restartArmed = true;
    btn.textContent = 'Confirmer la réinitialisation ?';
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      restartArmed = false;
      btn.textContent = 'Réinitialiser la partie';
    }, 5000);
    return;
  }
  restartArmed = false;
  clearTimeout(restartTimer);
  btn.textContent = 'Réinitialiser la partie';
  hostApi('/api/host/restart', { method: 'POST' })
    .then(() => { toast('Partie réinitialisée : tout le monde retourne au salon.', 'success'); poll(); })
    .catch((err) => toast(err.message));
}

function init() {
  el('host-settings').addEventListener('submit', saveSettings);
  el('host-copy').addEventListener('click', copyJoinUrl);
  el('host-restart').addEventListener('click', onRestartClick);
  for (const id of ['set-apikey', 'set-llm', 'set-tts', 'set-voice']) {
    el(id).addEventListener('input', () => dirtyFields.add(id));
  }
  poll();
  setInterval(poll, 3000);
}

init();
