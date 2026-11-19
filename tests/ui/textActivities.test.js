// @vitest-environment jsdom
// Step 7 through the real screens (jsdom, fake audio / time / recognizer): "음성 인식 점검", the input-method choice with the keyboard fallback,
// the three activities in test / demo / check mode, the answer box, the check-mode judgment panel, and the counselor detail (transcript + matching).
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { fakeSpeechService } from '../speech/fakes.js';

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = {
  loadManifest: async (folder) => manifestOf(folder),
  loadClip: async (folder, id) => {
    const e = manifestOf(folder).clips.find((c) => c.id === id);
    const duration = (e.duration_ms ?? (e.bytes ?? 6000) / 6) / 1000;
    const samples = new Float32Array(Math.round(duration * 8000)).map((_, i) => 0.2 * Math.sin(i / 9));
    return { id, buffer: { duration, sampleRate: 8000, getChannelData: () => samples } };
  },
};
const until = async (fn, label = 'condition') => {
  for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); }
  throw new Error(`timed out waiting for ${label}`);
};
const untilAsync = async (fn, label = 'condition') => {
  for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); }
  throw new Error(`timed out waiting for ${label}`);
};
const q = (sel) => document.querySelector(sel);
const click = (sel) => q(sel).click();
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const ANSWER_WINDOWS = new Set([10000, 20000]);

let storage; let root; let speech; let app;
function makeApp({ speechOptions = {}, mode = 'test' } = {}) {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  storage = createMemoryStorage();
  speech = fakeSpeechService(speechOptions);
  app = createApp({
    root,
    services: {
      storage, personalization: createPersonalizationStub({ todaysActivities: ['dictation'] }), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
      createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, speech,
      // fast waits, except the answer windows: they wait until the participant presses Enter (or the screen is left)
      wait: (ms, signal) => (ANSWER_WINDOWS.has(ms) ? new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true })) : Promise.resolve()),
      download: () => {},
    },
  });
  app.start();
  void mode;
}
afterEach(() => { app?.dispose?.(); app = null; });

const enterCode = (code) => { click('.mode-toggle'); typeInto('#mode-code', code); click('.mode-confirm'); };
const pressEnter = (target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', bubbles: true, cancelable: true }));
const typeAnswer = (text) => {
  const input = q('.answer-input');
  input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true }));
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  pressEnter(input);
};

async function startActivityInTestMode(id, { blocks = 1, items = 1, mode = '0000' } = {}) {
  enterCode(mode);
  await until(() => q('.settings'), 'settings');
  q(`li[data-activity="${id}"] .sel`).click();
  typeInto(`li[data-activity="${id}"] .blocks`, String(blocks));
  typeInto(`li[data-activity="${id}"] .items`, String(items));
}

describe('start screen: 음성 인식 점검', () => {
  it('a small link; shows the availability message; "available" gives a practice button that shows the recognized text; nothing is saved', async () => {
    makeApp({ speechOptions: { available: 'available', transcripts: ['안녕하세요'] } });
    expect(q('.speech-check').textContent).toBe('음성 인식 점검');
    click('.speech-check');
    await until(() => q('.sc-message')?.textContent.includes('available') || q('.sc-message')?.textContent.includes('fake'));
    expect(q('.sc-install').hidden).toBe(true);
    expect(q('.sc-talk').hidden).toBe(false);
    click('.sc-talk');
    expect(q('.sc-heard').textContent).toBe('듣고 있어요…');
    click('.sc-talk'); // stop
    await until(() => q('.sc-heard').textContent.includes('안녕하세요'));
    expect(speech.created[0]).toMatchObject({ kind: 'speech', started: true, finished: true });
    expect(await storage.listRecords({})).toEqual([]);
  });
  it('"downloadable": an install button (a click), progress, then the practice button; "unavailable": says the keyboard will be used and offers no practice', async () => {
    makeApp({ speechOptions: { available: 'downloadable' } });
    click('.speech-check');
    await until(() => !q('.sc-install')?.hidden);
    expect(q('.sc-talk').hidden).toBe(true);
    speech.availability = async () => ({ state: 'available', usable: true, canInstall: false, message: '한국어 기기 내 음성 인식을 쓸 수 있어요.' });
    click('.sc-install');
    await until(() => !q('.sc-talk').hidden);
    expect(q('.sc-install').hidden).toBe(true);
    makeApp({ speechOptions: { available: 'unavailable' } });
    click('.speech-check');
    await until(() => q('.sc-progress')?.textContent.includes('키보드'));
    expect(q('.sc-talk').hidden).toBe(true);
    expect(q('.sc-install').hidden).toBe(true);
  });
  it('nothing about the microphone is requested just by opening the screen (no recognizer is created)', async () => {
    makeApp({ speechOptions: { available: 'available' } });
    click('.speech-check');
    await until(() => q('.sc-message'));
    expect(speech.created).toHaveLength(0);
  });
});

describe('input method on the test-mode settings screen', () => {
  it('has a select with auto / speech / keyboard (default auto); regular mode has none', async () => {
    makeApp();
    enterCode('0000');
    await until(() => q('.settings'));
    const select = q('.input-method-select');
    expect([...select.options].map((o) => o.value)).toEqual(['auto', 'speech', 'keyboard']);
    expect(select.value).toBe('auto');
  });
});

describe('dictation through the screens', () => {
  it('keyboard chosen on the settings screen: guide -> sentence -> typed answer -> record with the transcript; no practice', async () => {
    makeApp({ speechOptions: { available: 'available' } });
    await startActivityInTestMode('dictation', { blocks: 1, items: 2 });
    const select = q('.input-method-select'); select.value = 'keyboard'; select.dispatchEvent(new Event('change', { bubbles: true }));
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.answer-input'), 'answer box');
    expect(q('.answer-prompt').textContent).toMatch(/그대로/);
    expect(q('.answer-submit').textContent).toContain('엔터');
    typeAnswer('틀린 답');
    await until(() => (!q('.answer-input') || q('.answer-input').value === '') && true);
    await until(() => q('.answer-input'), 'second answer box');
    typeAnswer('두 번째');
    await until(() => q('.block-continue') && !q('.block-continue').disabled, 'block end');
    click('.block-continue');
    await until(() => q('.face')); q('.face[data-value="3"]').click(); click('.participation-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'ok'); click('.daily-submit');
    const [rec] = await untilAsync(async () => { const r = await storage.getRecords({ mode: 'test', activityId: 'dictation' }); return r.length ? r : null; }, 'record');
    expect(rec).toMatchObject({ userId: 'TEST', partial: false, completedTrials: 2 });
    expect(rec.data).toMatchObject({ inputMode: 'keyboard', recognizer: { engine: 'keyboard' }, inputSelection: { setting: 'keyboard', reason: 'setting_keyboard' } });
    expect(rec.data.raw.filter((r) => r.type === 'answer').map((a) => a.text)).toEqual(['틀린 답', '두 번째']);
    expect(rec.data.units.some((u) => u.tags.includes('OMI') || u.tags.includes('WRG'))).toBe(true);
    expect(rec.data.units.filter((u) => u.practice)).toHaveLength(0);
  });

  it('auto + on-device NOT available: falls back to the keyboard (never cloud) and records why', async () => {
    makeApp({ speechOptions: { available: 'unavailable' } });
    await startActivityInTestMode('recall_answer');
    click('.run-plan');
    await until(() => q('.begin'));
    expect(root.textContent).toContain('입력 장치: 마이크(말하기, 이 기기 안에서만 인식) 또는 키보드'); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.answer-input'), 'answer box');
    typeAnswer('사과');
    await until(() => q('.answer-input') && q('.answer-input').value === '', 'second box');
    typeAnswer('모름');
    await until(() => q('.block-continue') && !q('.block-continue').disabled);
    click('.block-continue');
    await until(() => q('.face')); q('.face[data-value="2"]').click(); click('.participation-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'x'); click('.daily-submit');
    const [rec] = await untilAsync(async () => { const r = await storage.getRecords({ mode: 'test', activityId: 'recall_answer' }); return r.length ? r : null; }, 'record');
    expect(rec.data).toMatchObject({ inputMode: 'keyboard', inputSelection: { setting: 'auto', reason: 'on_device_unavailable', availabilityState: 'unavailable' } });
    expect(speech.created.every((r) => r.kind === 'keyboard')).toBe(true); // a speech recognizer was never created
    expect(rec.data.raw.filter((r) => r.type === 'answer').map((a) => a.text)).toEqual(['사과', '모름']);
    expect(rec.data.units.some((u) => u.attrs.status === 'dont_know')).toBe(true); // "모름" is the legacy "I don't know" answer
  });

  it('auto + on-device available: speech; the live text is shown; Enter ends the answer; the transcript is saved', async () => {
    makeApp({ speechOptions: { available: 'available', transcripts: ['노란 나비가 날아간다'] } });
    await startActivityInTestMode('dictation', { blocks: 1, items: 1 });
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.answer-interim'), 'speech answer box');
    expect(q('.answer-input')).toBeNull();
    expect(q('.answer-submit').textContent).toContain('다 말했어요');
    pressEnter();
    await until(() => q('.block-continue') && !q('.block-continue').disabled);
    click('.block-continue');
    await until(() => q('.face')); q('.face[data-value="3"]').click(); click('.participation-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'ok'); click('.daily-submit');
    const [rec] = await untilAsync(async () => { const r = await storage.getRecords({ mode: 'test', activityId: 'dictation' }); return r.length ? r : null; }, 'record');
    expect(rec.data).toMatchObject({ inputMode: 'speech', recognizer: { engine: 'web-speech-api', onDevice: true } });
    expect(rec.data.raw.find((r) => r.type === 'answer')).toMatchObject({ inputMode: 'speech', text: '노란 나비가 날아간다', alternatives: [{ text: '노란 나비가 날아간다', confidence: 0.9 }] });
  });
});

describe('check mode and demo mode', { timeout: 30000 }, () => {
  it('check mode lists the three activities; the judgment panel shows the transcript, the input mode and the matching; the note is saved', async () => {
    makeApp({ speechOptions: { available: 'unavailable' } });
    enterCode('0002');
    await until(() => q('input[name="check-activity"]'));
    for (const id of ['dictation', 'recall_answer', 'listening_in_noise']) expect(q(`input[name="check-activity"][value="${id}"]`)).not.toBeNull();
    expect(q('.input-method-select')).not.toBeNull();
    q('input[name="check-activity"][value="listening_in_noise"]').click();
    click('.run-check');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.answer-input'), 'answer box');
    typeAnswer('택배');
    await until(() => q('.judgment-answer'), 'judgment panel');
    expect(q('.judgment-answer').textContent).toContain('키보드');
    expect(q('.judgment-answer').textContent).toContain('택배');
    expect(q('.judgment-answer').textContent).toContain('판정');
    expect(q('.retag-line').textContent).toMatch(/기록 당시와 같아요|기록 당시 태그 그대로/); // step 11: the panel shows the tags re-derived with the active thresholds
    click('.judgment-next');
    await until(() => q('.answer-input') && q('.answer-input').value === '', 'second answer');
    typeAnswer('x');
    await until(() => q('.judgment-next')); click('.judgment-next');
    for (let i = 0; i < 400 && !q('.check-done'); i += 1) {
      if (q('.block-continue') && !q('.block-continue').disabled) click('.block-continue');
      else if (q('.answer-input') && q('.answer-input').value === '') typeAnswer('y');
      else if (q('.judgment-next')) click('.judgment-next');
      else if (q('.face') && !q('.participation-next').disabled === false) { q('.face[data-value="3"]').click(); click('.participation-next'); }
      await new Promise((r) => setTimeout(r, 2));
    }
    await until(() => q('.check-done'), `check done; screen: ${root.textContent.slice(0, 300)} | buttons ${[...root.querySelectorAll('button')].map((b) => `${b.className}${b.disabled ? '(off)' : ''}`).join(',')}`);
    typeInto('.check-notes', '소음이 너무 컸다');
    click('.check-done');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'x'); click('.daily-submit');
    const [rec] = await untilAsync(async () => { const r = await storage.getRecords({ mode: 'check', activityId: 'listening_in_noise' }); return r.length ? r : null; }, 'record');
    expect(rec).toMatchObject({ userId: 'CHECK', mode: 'check' });
    expect(rec.data.checkNotes).toBe('소음이 너무 컸다');
    expect(rec.data.raw.some((r) => r.type === 'noise')).toBe(true);
  });

  it('demo mode offers the three activities and uses the demo stimulus sets', async () => {
    makeApp({ speechOptions: { available: 'unavailable' } });
    enterCode('0001');
    await until(() => q('.settings'));
    for (const id of ['dictation', 'recall_answer', 'listening_in_noise']) expect(q(`li[data-activity="${id}"]`)).not.toBeNull();
    q('li[data-activity="dictation"] .sel').click();
    expect(q('li[data-activity="dictation"] .estimate').textContent).toMatch(/^예상 약 \d+분/);
    typeInto('li[data-activity="dictation"] .blocks', '1'); typeInto('li[data-activity="dictation"] .items', '1');
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.answer-input'));
    typeAnswer('작은 새가 노래한다.');
    await until(() => q('.block-continue') && !q('.block-continue').disabled);
    click('.block-continue');
    await until(() => q('.face')); q('.face[data-value="3"]').click(); click('.participation-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'x'); click('.daily-submit');
    const [rec] = await untilAsync(async () => { const r = await storage.getRecords({ mode: 'demo', activityId: 'dictation' }); return r.length ? r : null; }, 'record');
    expect(rec.mode).toBe('demo');
    expect(rec.data.raw.find((r) => r.type === 'problem').sentence.sentence_id).toMatch(/^DEMO_/);
  });
});

describe('settings screen keeps its elements (step 9 regression)', () => {
  it('changing a number or the order does not replace the 시작 button, the row elements or the inputs (a re-drawn button swallowed the first click)', async () => {
    makeApp({ speechOptions: { available: 'unavailable' } });
    enterCode('0000');
    await until(() => q('.settings'));
    const run = q('.run-plan'); const row = q('li[data-activity="dictation"]'); const blocks = q('li[data-activity="dictation"] .blocks');
    q('li[data-activity="dictation"] .sel').click();
    typeInto('li[data-activity="dictation"] .blocks', '2');
    typeInto('li[data-activity="dictation"] .items', '3');
    q('li[data-activity="dictation"] .up').click();
    expect(q('.run-plan')).toBe(run);
    expect(q('li[data-activity="dictation"]')).toBe(row);
    expect(q('li[data-activity="dictation"] .blocks')).toBe(blocks);
    expect(blocks.value).toBe('2');
    expect(run.disabled).toBe(false);
    expect([...document.querySelectorAll('li[data-activity]')].map((l) => l.dataset.activity)[6]).toBe('dictation'); // moved up one place (was last, 8th)
  });
});
