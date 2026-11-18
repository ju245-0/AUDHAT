// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createClock } from '../../src/activities/framework/index.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';

const doc = JSON.parse(readFileSync('public/audio/voice_reaction/manifest.web.json', 'utf-8'));
const loader = {
  loadManifest: async () => ({ stimulusSetVersion: 'legacy-v0', provisional: true, clips: doc.clips }),
  loadClip: async (folder, id) => ({ id, buffer: { duration: doc.clips.find((c) => c.id === id).duration_ms / 1000 } }),
};

const until = async (fn, label = 'condition') => {
  for (let i = 0; i < 400; i += 1) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error(`timed out waiting for ${label}`);
};
const q = (sel) => document.querySelector(sel);
const click = (sel) => q(sel).click();

let root; let storage; let audioContext; let downloads;
function makeApp(over = {}) {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  storage = createMemoryStorage();
  audioContext = fakeAudioContext({ state: 'suspended' });
  downloads = [];
  const app = createApp({
    root,
    services: {
      storage, personalization: createPersonalizationStub({ todaysActivities: ['voice_reaction'] }),
      getAudioContext: () => audioContext, createProvider: (mode) => createStimulusProvider({ loader, mode }),
      clock: createClock(), win: window, doc: document, activities: ACTIVITIES, wait: async () => {},
      download: (text) => downloads.push(text), ...over,
    },
  });
  app.start();
  return app;
}
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const openModeBox = () => click('.mode-toggle');
const enterCode = (code) => { openModeBox(); typeInto('#mode-code', code); click('.mode-confirm'); };

beforeEach(() => { vi.restoreAllMocks(); });

describe('start screen', () => {
  it('shows a participant code field and a small "테스트 모드" text button that reveals a code field', () => {
    makeApp();
    expect(q('#participant-code')).not.toBeNull();
    expect(q('.mode-toggle').textContent).toBe('테스트 모드');
    expect(q('.mode-box').hidden).toBe(true);
    openModeBox();
    expect(q('.mode-box').hidden).toBe(false);
  });
  it('a wrong mode code shows an error and clears the field', () => {
    makeApp();
    enterCode('9999');
    expect(q('.mode-error').textContent).toMatch(/올바르지/);
    expect(q('#mode-code').value).toBe('');
    expect(q('.banner')).toBeNull();
  });
  it('an empty participant code is refused with a message (regular mode)', () => {
    makeApp();
    click('.start');
    expect(q('.error').textContent).toMatch(/참가자 코드/);
    expect(q('.start-today')).toBeNull();
  });
  it('0000 opens test mode with a full-width "테스트 모드" banner and the settings screen', async () => {
    makeApp();
    enterCode('0000');
    await until(() => q('.settings'), 'settings');
    expect(q('.banner-full').textContent).toBe('테스트 모드');
    expect(q('.banner-corner')).toBeNull();
  });
  it('0001 opens demo mode with the small "시연 모드" corner label', async () => {
    makeApp();
    enterCode('0001');
    await until(() => q('.settings'), 'settings');
    expect(q('.banner-corner').textContent).toBe('시연 모드');
    expect(q('.banner-full')).toBeNull();
  });
  it('0002 opens check mode: pick one activity', async () => {
    makeApp();
    enterCode('0002');
    await until(() => q('input[name="check-activity"]'), 'picker');
    expect(document.querySelectorAll('input[name="check-activity"]')).toHaveLength(1);
    expect(q('.run-check').disabled).toBe(true);
  });
  it('the export button downloads a JSON of the stored records', async () => {
    makeApp();
    await storage.saveRecord({ userId: 'P1', activityId: 'voice_reaction', recordedAt: '2026-11-19T00:00:00.000Z', mode: 'regular', data: { units: [] } });
    click('.export');
    await until(() => downloads.length, 'download');
    expect(JSON.parse(downloads[0]).records).toHaveLength(1);
  });
});

describe('regular mode: 오늘의 활동', () => {
  it('shows the stub activities and the Korean preference question; a choice is needed to start; the choice goes to onPreferenceSelected', async () => {
    const seen = [];
    makeApp({ personalization: createPersonalizationStub({ todaysActivities: ['voice_reaction'], onSelected: async (u, a) => seen.push([u, a]) }) });
    typeInto('#participant-code', ' P001 ');
    click('.start');
    await until(() => q('input[name="preferred"]'), 'today');
    expect(root.textContent).toContain('오늘 가장 마음에 드는 활동을 골라주세요.');
    expect(root.textContent).toContain('목소리 반응하기');
    expect(q('.start-today').disabled).toBe(true);
    q('input[name="preferred"]').click();
    expect(q('.start-today').disabled).toBe(false);
    click('.start-today');
    await until(() => seen.length, 'preference');
    expect(seen).toEqual([['P001', 'voice_reaction']]);
  });
  it('has no settings screen, no skip, no records panel in regular mode', async () => {
    makeApp();
    typeInto('#participant-code', 'P001');
    click('.start');
    await until(() => q('input[name="preferred"]'));
    expect(q('.settings')).toBeNull();
    q('input[name="preferred"]').click();
    click('.start-today');
    await until(() => q('.begin'), 'begin');
    click('.begin');
    await until(() => q('.guide-ok'), 'guide');
    expect(q('.skip')).toBeNull();
    expect(q('.records')).toBeNull();
    expect(q('.abort')).toBeNull();
  });
});

describe('settings screen (test / demo)', () => {
  async function openSettings(code = '0000') {
    makeApp();
    enterCode(code);
    await until(() => q('.settings'), 'settings');
  }
  it('has a checkbox, up/down buttons, blocks (1-20) and items (1-60) inputs and an estimated time per activity', async () => {
    await openSettings();
    expect(q('.sel')).not.toBeNull();
    expect(q('.up')).not.toBeNull(); expect(q('.down')).not.toBeNull();
    expect(q('.blocks').min).toBe('1'); expect(q('.blocks').max).toBe('20');
    expect(q('.items').min).toBe('1'); expect(q('.items').max).toBe('60');
    expect(q('.estimate').textContent).toMatch(/^예상 약 \d+분 \d+초$/);
    expect(q('.run-plan').disabled).toBe(true);
    q('.sel').click();
    expect(q('.run-plan').disabled).toBe(false);
  });
  it('shows the legacy-style warning when the pool has fewer problems than requested', async () => {
    await openSettings();
    q('.sel').click();
    typeInto('.blocks', '3'); typeInto('.items', '5');
    expect(q('.warnings').textContent).toMatch(/목소리 반응하기: 문제은행에 6개뿐이라 요청한 15문제 중 6문제만 출제됩니다\./);
  });
  it('out-of-range numbers are brought back into range', async () => {
    await openSettings();
    typeInto('.blocks', '99');
    expect(q('.blocks').value).toBe('20');
    typeInto('.items', '0');
    expect(q('.items').value).toBe('1');
  });
});

/** Click through one voice-reaction session. */
async function playThrough({ problems = 1 } = {}) {
  await until(() => q('.begin'), 'begin'); click('.begin');
  await until(() => q('.guide-ok'), 'guide'); click('.guide-ok');
  for (let i = 0; i < problems; i += 1) {
    await until(() => q('.start-problem'), 'reference'); click('.start-problem');
    if (q('.judgment-next') || await until(() => q('.judgment-next') || q('.start-problem') || q('.check-done') || q('.home'), 'after problem').then((el) => el.className === 'judgment-next')) {
      if (q('.judgment-next')) click('.judgment-next');
    }
  }
}

describe('running an activity', () => {
  it('test mode: abort saves a partial record for user TEST', async () => {
    makeApp();
    enterCode('0000');
    await until(() => q('.settings'));
    q('.sel').click();
    typeInto('.blocks', '1'); typeInto('.items', '2');
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.start-problem'));
    expect(q('.skip')).not.toBeNull(); expect(q('.records')).not.toBeNull();
    click('.abort');
    await until(() => q('.home'), 'home');
    const [rec] = await storage.getRecords({ mode: 'test' });
    expect(rec).toMatchObject({ userId: 'TEST', mode: 'test', partial: true, completedTrials: 0 });
    expect(rec.data.status).toBe('aborted');
  });

  it('check mode: after a problem a judgment panel appears, and ONE note is saved in data.checkNotes with mode "check"', async () => {
    makeApp();
    enterCode('0002');
    await until(() => q('input[name="check-activity"]'));
    q('input[name="check-activity"]').click();
    click('.run-check');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    typeInto('.check-notes', '키 안내가 헷갈렸다');
    // problems in this session: the fitted volume; click through each one
    for (let guard = 0; guard < 20; guard += 1) {
      const el = await until(() => q('.start-problem') || q('.judgment-next') || q('.check-done'), 'next step');
      if (el.className === 'start-problem') click('.start-problem');
      else if (el.className === 'judgment-next') click('.judgment-next');
      else break;
    }
    expect(q('.check-notes').value).toBe('키 안내가 헷갈렸다');
    click('.check-done');
    await until(() => q('.home'), 'home');
    const [rec] = await storage.getRecords({ mode: 'check' });
    expect(rec).toMatchObject({ userId: 'CHECK', mode: 'check', partial: false });
    expect(rec.data.checkNotes).toBe('키 안내가 헷갈렸다');
    expect(rec.data.units.length).toBeGreaterThan(0);
  });

  it('audio that cannot start (context stays suspended) shows a message and never starts the activity', async () => {
    makeApp();
    audioContext.resume = async () => {};
    enterCode('0000');
    await until(() => q('.settings'));
    q('.sel').click(); click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.error'), 'error');
    expect(q('.error').textContent).toMatch(/소리를 재생할 수 없어요/);
    expect(await storage.getRecords({})).toEqual([]);
  });
});
