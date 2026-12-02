// The hook in src/modes/personalization.js: allocation when the designer filled in personalization + links, otherwise the stub. NO real weights: fixtures only.
import { describe, expect, it } from 'vitest';
import { createAllocatingPersonalization, createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createEmptySettings } from '../../src/designer/model.js';
import { tagsOf } from '../../src/designer/dictionary.js';
import { newFlowRecord } from '../../src/flow/flowRecords.js';
import { session, flow } from '../counselor/data.test.js';

const POOL = ['song_word', 'dictation', 'voice_reaction', 'recall_answer', 'shape_direction_switch'];
const ELEMENT_OF = { song_word: 'sustained', dictation: 'working_memory', voice_reaction: 'selective', recall_answer: 'inhibition', shape_direction_switch: 'switching' };
const CORRECT = { song_word: 'HIT', dictation: 'COR', voice_reaction: 'HIT', recall_answer: 'COR', shape_direction_switch: 'COR' };
const ELEMS = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory', 'processing_speed'];

/** A designer document in which each pool activity has one rate value (correct / trial count) feeding ONE element. */
function designerDoc(extra = {}) {
  const doc = { ...createEmptySettings(), settingsVersion: 4, activityElementLinks: {}, calcValueMaps: {}, elementMaps: {}, ...extra };
  for (const a of POOL) {
    const cols = [...tagsOf(a), 'trial_count'];
    doc.calcValueMaps[a] = { acc: { type: 'rate', num: Object.fromEntries(cols.map((c) => [c, c === CORRECT[a] ? 1 : 0])), den: Object.fromEntries(cols.map((c) => [c, c === 'trial_count' ? 1 : 0])) } };
    doc.elementMaps[a] = { [ELEMENT_OF[a]]: { num: { acc: 1 }, den: {} } };
    doc.activityElementLinks[a] = Object.fromEntries(ELEMS.map((e) => [e, e === ELEMENT_OF[a] ? 1 : 0]));
  }
  return doc;
}
const unit = (id, tag) => ({ id, tags: [tag], measures: {}, attrs: {} });
/** accuracy per activity: how many of 4 units are right */
const sessionOf = (act, right, day, id) => session({ id, activityId: act, sessionId: id, recordedAt: `${day}T03:00:00.000Z`, data: { units: Array.from({ length: 4 }, (_, i) => unit(`${id}:${i}`, i < right ? CORRECT[act] : 'OMI')) } });
const NOW = () => new Date(2026, 11, 10, 9, 0, 0); // local 2026-12-10

async function setup({ designer, flows = [], sessions = [] }) {
  const storage = createMemoryStorage();
  for (const r of [...flows, ...sessions]) await storage.saveRecord(r);
  const stub = createPersonalizationStub({ todaysActivities: ['voice_reaction', 'song_word', 'dictation'], count: 3 });
  return createAllocatingPersonalization({ stub, storage, getDesigner: () => designer, now: NOW, pool: POOL, defaults: { activitiesPerDay: 3, minutes: () => 5 } });
}

describe('getTodaysActivities', () => {
  it('without designer settings (or without personalization values) it is exactly the stub', async () => {
    for (const designer of [null, createEmptySettings(), designerDoc()]) {
      const p = await setup({ designer });
      expect(await p.getTodaysActivities('P001')).toEqual(['voice_reaction', 'song_word', 'dictation']);
      expect(p.lastAllocation()).toBe(null);
    }
  });
  it('with incomplete links it stays on the stub', async () => {
    const d = designerDoc({ personalization: { activitiesPerDay: 2 } });
    delete d.activityElementLinks.dictation;
    expect(await (await setup({ designer: d })).getTodaysActivities('P001')).toEqual(['voice_reaction', 'song_word', 'dictation']);
  });
  it('with personalization values and links but no data yet: rotation (scores missing), N from the settings', async () => {
    const p = await setup({ designer: designerDoc({ personalization: { activitiesPerDay: 2 } }) });
    const list = await p.getTodaysActivities('P001');
    expect(list.length).toBe(2);
    expect(p.lastAllocation()).toMatchObject({ mode: 'rotation', reason: 'scores_missing', settingsVersion: 4 });
  });
  it('with data it allocates by the lowest element score and returns a snapshot', async () => {
    const sessions = [
      sessionOf('song_word', 3, '2026-12-08', 's1'), sessionOf('dictation', 4, '2026-12-08', 's2'), sessionOf('voice_reaction', 2, '2026-12-08', 's3'),
      sessionOf('recall_answer', 1, '2026-12-08', 's4'), sessionOf('shape_direction_switch', 3, '2026-12-08', 's5'),
    ];
    const flows = [flow({ id: 'F1', data: { day: '2026-12-08', plan: POOL.map((a, i) => ({ order: i + 1, activityId: a, name: a, status: 'completed' })) } })];
    const p = await setup({ designer: designerDoc({ personalization: { activitiesPerDay: 2, rankRatios: [10, 1, 1, 1, 1] } }), flows, sessions });
    const list = await p.getTodaysActivities('P001');
    const snap = p.lastAllocation();
    expect(snap.mode).toBe('allocation');
    expect(snap.ranks).toMatchObject({ inhibition: 1, selective: 2, switching: 4, sustained: 3, working_memory: 5 });
    expect(snap.elementScores.inhibition.value).toBeCloseTo(0.25, 5);
    expect(snap.activityScores).toBeDefined();
    expect(list.length).toBe(2);
    expect(snap.chosen.map((c) => c.id)).toEqual(list);
    expect(snap.usesExample).toBe(false);
    expect((await p.getTodaysActivities('P001'))).toEqual(list); // deterministic
  });
  it('an example marker in the used tables sets usesExample on the snapshot', async () => {
    const d = designerDoc({ personalization: { activitiesPerDay: 2 }, exampleCells: { personalization: { activitiesPerDay: { value: true } } } });
    const p = await setup({ designer: d });
    await p.getTodaysActivities('P001');
    expect(p.lastAllocation().usesExample).toBe(true);
  });
});

describe('data.allocation on the day-session record', () => {
  const plan = [{ activityId: 'dictation', name: 'd', plannedBlocks: 1, plannedItemsPerBlock: 1 }];
  it('is stored when given and kept out of the preference object', () => {
    const rec = newFlowRecord({ id: 'F', userId: 'P', mode: 'regular', plan, preference: { todays: ['dictation'], chosen: 'dictation', allocation: { algorithmVersion: 'alloc-1', chosen: [{ id: 'dictation' }] } } });
    expect(rec.data.allocation.algorithmVersion).toBe('alloc-1');
    expect(rec.data.preference).toEqual({ todays: ['dictation'], chosen: 'dictation' });
  });
  it('old shape is unchanged (no allocation key, same preference)', () => {
    const rec = newFlowRecord({ id: 'F', userId: 'P', mode: 'regular', plan, preference: { todays: ['dictation'], chosen: null } });
    expect('allocation' in rec.data).toBe(false);
    expect(rec.data.preference).toEqual({ todays: ['dictation'], chosen: null });
    expect(newFlowRecord({ id: 'F', userId: 'P', mode: 'test', plan }).data.preference).toBe(null);
  });
  it('the storage accepts the snapshot (no derived-score key names)', async () => {
    const storage = createMemoryStorage();
    const rec = newFlowRecord({ id: 'F', userId: 'P', mode: 'regular', plan, preference: { todays: ['dictation'], chosen: null, allocation: { elementScores: { inhibition: { value: 0.2, type: 'rate', ranked: true } }, activityScores: { dictation: 80 }, chosen: [{ id: 'dictation', minutes: 5, gain: 0.1 }] } } });
    await expect(storage.saveRecord(rec)).resolves.toBeDefined();
  });
});
