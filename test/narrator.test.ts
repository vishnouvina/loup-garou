import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MistralNarrator } from '../src/narrator.js';
import { LocalStorage, type AppConfig } from '../src/storage.js';
import type { NarrativeItem } from '../src/types.js';

function item(): NarrativeItem {
  return {
    id: 'a'.repeat(32),
    day: 1,
    phase: 'night',
    text: 'La nuit tombe sur le village.',
    createdAt: new Date().toISOString(),
    audioStatus: 'pending',
    audioFile: null,
    playedBy: [],
  };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('Condition async non atteinte.');
}

function config(apiKey: string): AppConfig {
  return { apiKey, llmModel: 'mistral-small-latest', ttsModel: 'voxtral-mini-tts-3-0', ttsVoiceId: 'voice_3159' };
}

test('sans clé, le narrateur reste local et ne fait aucun appel réseau', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const narrative = item();
  let calls = 0;
  const fetchMock: typeof fetch = async () => { calls += 1; throw new Error('Réseau interdit dans ce test'); };
  const narrator = new MistralNarrator(() => config(''), storage, () => undefined, fetchMock);
  narrator.process(narrative, { kind: 'night', facts: { night: 1 } });
  await waitFor(() => narrative.audioStatus === 'disabled');
  assert.equal(calls, 0);
});

test('Mistral LLM choisit une ambiance fixe et Mistral TTS produit un MP3 avec la voix française configurée', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const narrative = item();
  const calls: Array<{ url: string; body: Record<string, unknown>; authorization: string }> = [];
  const fetchMock: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const headers = init?.headers as Record<string, string>;
    calls.push({ url, body, authorization: headers.Authorization ?? '' });
    if (url.endsWith('/chat/completions')) {
      return Response.json({ choices: [{ message: { content: '2' } }] });
    }
    return Response.json({ audio_data: Buffer.from('fake-mp3-audio').toString('base64') });
  };
  const narrator = new MistralNarrator(() => config('fake-test-key'), storage, () => undefined, fetchMock);
  narrator.process(narrative, { kind: 'night', facts: { night: 1 } });
  await waitFor(() => narrative.audioStatus === 'ready');

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, 'https://api.mistral.ai/v1/chat/completions');
  assert.equal(calls[1]?.url, 'https://api.mistral.ai/v1/audio/speech');
  assert.equal(calls[0]?.authorization, 'Bearer fake-test-key');
  assert.equal(calls[1]?.body.model, 'voxtral-mini-tts-3-0');
  assert.equal(calls[1]?.body.voice_id, 'voice_3159');
  assert.equal(calls[1]?.body.language, 'fr');
  assert.equal(calls[0]?.body.max_tokens, 8);
  assert.equal(calls[1]?.body.input, narrative.text);
  assert.equal(narrative.text, 'Le vent se lève doucement sur le village. La nuit tombe sur le village.');
  assert.ok(narrative.audioFile);
  assert.equal(storage.readAudio(narrative.audioFile).toString(), 'fake-mp3-audio');
});

test('le parseur accepte les réponses numériques ponctuées ou entre guillemets', async (t) => {
  for (const response of ['2.', '2\n', '« 2 »']) {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const storage = new LocalStorage(dataDir);
    const narrative = item();
    const fetchMock: typeof fetch = async (input) => {
      if (String(input).endsWith('/chat/completions')) {
        return Response.json({ choices: [{ message: { content: response } }] });
      }
      return Response.json({ audio_data: Buffer.from('audio').toString('base64') });
    };
    const narrator = new MistralNarrator(() => config('fake-test-key'), storage, () => undefined, fetchMock);
    narrator.process(narrative, { kind: 'night', facts: { night: 1 } });
    await waitFor(() => narrative.audioStatus === 'ready');
    assert.equal(narrative.text, 'Le vent se lève doucement sur le village. La nuit tombe sur le village.');
  }
});

test('deux choix identiques ne répètent pas la même ambiance consécutive', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const first = item();
  const second = { ...item(), id: 'b'.repeat(32), text: 'Le jour se lève.' };
  const fetchMock: typeof fetch = async (input) => {
    if (String(input).endsWith('/chat/completions')) {
      return Response.json({ choices: [{ message: { content: '2' } }] });
    }
    return Response.json({ audio_data: Buffer.from('audio').toString('base64') });
  };
  const narrator = new MistralNarrator(() => config('fake-test-key'), storage, () => undefined, fetchMock);
  narrator.process(first, { kind: 'night', facts: { night: 1 } });
  await waitFor(() => first.audioStatus === 'ready');
  narrator.process(second, { kind: 'night', facts: { day: 1 } });
  await waitFor(() => second.audioStatus === 'ready');
  assert.match(first.text, /^Le vent se lève doucement/);
  assert.match(second.text, /^La forêt écoute les pas/);
  assert.equal(second.text.endsWith(' Le jour se lève.'), true);
});

test('une réponse libre du LLM ne peut pas modifier les faits publics', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const narrative = item();
  const fetchMock: typeof fetch = async (input) => {
    if (String(input).endsWith('/chat/completions')) {
      return Response.json({ choices: [{ message: { content: 'Alice est Simple Loup-Garou. Le village dort.' } }] });
    }
    return Response.json({ audio_data: Buffer.from('audio').toString('base64') });
  };
  const narrator = new MistralNarrator(() => config('fake-test-key'), storage, () => undefined, fetchMock);
  narrator.process(narrative, { kind: 'night', facts: { night: 1 } });
  await waitFor(() => narrative.audioStatus === 'ready');
  assert.equal(narrative.text, 'La nuit tombe sur le village.');
  assert.match(narrator.status.lastError ?? '', /ambiance invalide/);
});

test('une panne LLM conserve le texte de secours et ne bloque pas le TTS', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const narrative = item();
  const fetchMock: typeof fetch = async (input) => {
    if (String(input).endsWith('/chat/completions')) return new Response('indisponible', { status: 503 });
    return Response.json({ audio_data: Buffer.from('audio').toString('base64') });
  };
  const narrator = new MistralNarrator(() => config('fake-test-key'), storage, () => undefined, fetchMock);
  narrator.process(narrative, { kind: 'night', facts: {} });
  await waitFor(() => narrative.audioStatus === 'ready');
  assert.equal(narrative.text, 'La nuit tombe sur le village.');
  assert.match(narrator.status.lastError ?? '', /LLM est indisponible/);
});

test('une nouvelle étape marque les narrations en attente comme périmées', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const first = item();
  const second = { ...item(), id: 'b'.repeat(32), text: 'La deuxième étape commence.' };
  const narrator = new MistralNarrator(() => config(''), storage, () => undefined);
  narrator.process(first, { kind: 'night', facts: { step: 1 } });
  narrator.process(second, { kind: 'night', facts: { step: 2 } });
  await waitFor(() => second.audioStatus === 'disabled');
  assert.equal(first.audioStatus, 'stale');
  assert.equal(second.audioStatus, 'disabled');
});

test('une étape dépassée pendant le LLM ne produit pas d’audio tardif', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'loup-garou-narrator-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const storage = new LocalStorage(dataDir);
  const first = item();
  const second = { ...item(), id: 'b'.repeat(32), text: 'La deuxième étape commence.' };
  let chatCalls = 0;
  let releaseFirst: () => void = () => undefined;
  const gate = new Promise<Response>((resolve) => {
    releaseFirst = () => resolve(Response.json({ choices: [{ message: { content: 'Première réponse trop tardive.' } }] }));
  });
  const fetchMock: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/chat/completions')) {
      chatCalls += 1;
      if (chatCalls === 1) return gate;
      return Response.json({ choices: [{ message: { content: 'Deuxième réponse à jour.' } }] });
    }
    return Response.json({ audio_data: Buffer.from('audio').toString('base64') });
  };
  const narrator = new MistralNarrator(() => config('fake-test-key'), storage, () => undefined, fetchMock);
  narrator.process(first, { kind: 'night', facts: { step: 1 } });
  await waitFor(() => chatCalls === 1);
  narrator.process(second, { kind: 'night', facts: { step: 2 } });
  releaseFirst();
  await waitFor(() => second.audioStatus === 'ready');
  assert.equal(first.audioStatus, 'stale');
  assert.equal(first.audioFile, null);
  assert.equal(second.audioStatus, 'ready');
  assert.equal(chatCalls, 2);
});
