import { describe, it, expect } from 'vitest';
import preset from '../../src/config/designerPreset.json';
import { parseSettingsJson } from '../../src/designer/io.js';
import { validateSettings, linksReport } from '../../src/designer/model.js';
import { exampleCount, hasExample } from '../../src/designer/example.js';
import { evaluateWithSettings } from '../../src/designer/evaluate.js';
import { allocateDay } from '../../src/designer/allocation.js';
import { loadPreset, seedDesignerFromPreset } from '../../src/designer/seed.js';
import { createMemoryDesignerStore } from '../../src/storage/index.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { buildResultCards } from '../../src/flow/resultCards.js';
import { session } from '../counselor/data.test.js';
import { ACTIVITY_IDS, TAG_DICTIONARY } from '../../src/designer/dictionary.js';

const loaded = () => { const r = parseSettingsJson(JSON.stringify(preset)); return r.settings ?? r.doc ?? r; };
describe('shipped example preset', () => {
  it('loads through the normal import without errors', () => {
    const r = parseSettingsJson(JSON.stringify(preset));
    expect(r.errors ?? []).toEqual([]);
    const s = loaded();
    expect(validateSettings(s).errors ?? []).toEqual([]);
    expect(exampleCount(s)).toBeGreaterThan(0);
  });
  it('link rows sum to 1', () => {
    const s = loaded();
    for (const a of ACTIVITY_IDS) { const sum = Object.values(s.activityElementLinks[a]).reduce((x, y) => x + y, 0); expect(Math.round(sum * 100) / 100).toBe(1); }
    expect(linksReport(s)).toBeTruthy();
  });
  it('every number is marked as an example', () => {
    const s = loaded();
    expect(hasExample(s, null, 'any')).toBe(true);
    for (const a of ACTIVITY_IDS) expect(hasExample(s, a, 'score')).toBe(true);
  });
  it('a hand-made record scores for each activity', () => {
    const s = loaded();
    for (const a of ACTIVITY_IDS) {
      const d = TAG_DICTIONARY[a];
      const units = [{ id: 'a', tags: [d.correct[0]], measures: { rt_ms: 500 }, attrs: {} }, { id: 'b', tags: [d.errors.find((t) => t === 'LAT' || t === 'OMI' || t === 'WRG')], measures: { rt_ms: 900 }, attrs: {} }];
      const r = evaluateWithSettings(s, a, units, {});
      expect(r.activityScore.status).toBe('ok');
    }
  });
  it('allocation example: day plan follows daySchedule; every activity is in the 7 days before each allocation day plus that day', () => {
    const s = loaded();
    const el = { selective: { value: 52, type: 'rate' }, inhibition: { value: 60, type: 'rate' }, working_memory: { value: 66, type: 'rate' }, sustained: { value: 70, type: 'rate' }, switching: { value: 81, type: 'rate' } };
    const act = { voice_reaction: 78, song_word: 64, instruction_key: 70, cheongbaek_flags: 58, shape_direction_switch: 85, recall_answer: 60, listening_in_noise: 45, dictation: 72 };
    const history = []; const plan = {}; const d0 = Date.UTC(2026, 0, 1);
    for (let day = 1; day <= 14; day += 1) {
      const date = new Date(d0 + (day - 1) * 864e5).toISOString().slice(0, 10);
      const out = allocateDay(s.personalization, s.activityElementLinks, el, act, history, date, { defaults: { activitiesPerDay: 3, minutes: () => 5 }, settingsVersion: 1 });
      plan[day] = out.activities.map((x) => x.id ?? x);
      history.push({ date, activities: out.activities });
    }
    expect(plan[1]).toHaveLength(8); expect(plan[14]).toHaveLength(8);
    for (let d = 2; d <= 13; d += 1) expect(plan[d]).toHaveLength(3);
    for (let d = 7; d <= 13; d += 1) { const seen = new Set(); for (let k = Math.max(1, d - 7); k <= d; k += 1) plan[k].forEach((i) => seen.add(i)); expect([...seen].sort()).toEqual([...ACTIVITY_IDS].sort()); }
  });
  it('loadPreset: no errors; only two link-design warnings', () => {
    const { settings, errors, warnings } = loadPreset(preset);
    expect(errors).toEqual([]);
    expect(warnings ?? []).toEqual([]);
    // the two design warnings below come from the given link numbers themselves (nothing is rejected)
    expect(validateSettings(settings).warnings).toEqual([expect.stringContaining('listening_in_noise: 0.4 이상인 요소가 하나도 없어요'), expect.stringContaining('switching: 활동 하나에만 연결돼 있어요')]);
  });
  it('a fresh profile seeds version 1 and the result card says 예시 가중치로 계산됨 (designer settings win over the provisional demo weights)', async () => {
    const store = createMemoryDesignerStore();
    expect(await seedDesignerFromPreset(store, preset)).toMatchObject({ seeded: true });
    const doc = await store.getActiveDesignerSettings();
    expect(doc.settingsVersion).toBe(1);
    setActiveDesigner(doc);
    try {
      const rec = session({ id: 'v1', activityId: 'voice_reaction', data: { units: [{ id: 'a', tags: ['HIT'], measures: {}, attrs: {} }, { id: 'b', tags: ['LAT'], measures: {}, attrs: {} }] } });
      const [card] = buildResultCards([{ activityId: 'voice_reaction', name: 'x', status: 'completed', sessionId: 's1' }], new Map([['s1', { ...rec, sessionId: 's1' }]]), { useProvisional: true });
      expect(JSON.stringify(card)).toContain('예시 가중치로 계산됨');
      expect(JSON.stringify(card)).not.toContain('가중치 미설정');
    } finally { setActiveDesigner(null); }
  });
});
