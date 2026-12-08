// The three states of the 오늘의 활동 screen (pure rule) and resuming an interrupted day record (same record, completed rows kept).
import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../src/storage/index.js';
import { INTERRUPTED_REASON, recoverAbandoned, todayState } from '../../src/flow/flowRecords.js';
import { runSession } from '../../src/flow/sessionFlow.js';

const DAY = '2026-12-10';
const row = (order, activityId, status, sessionId = null) => ({ order, activityId, name: activityId, status, sessionId, participation: null, plannedBlocks: 2, plannedItemsPerBlock: 1 });
const day = (id, status, plan, over = {}) => ({ id, userId: 'P1', activityId: 'daily_flow', sessionId: id, kind: 'flow', recordedAt: `${DAY}T03:00:00.000Z`, mode: 'regular',
  data: { status, startedAt: `${DAY}T03:00:00.000Z`, endedAt: null, mode: 'regular', day: DAY, plan, preference: { todays: plan.map((p) => p.activityId), chosen: plan[0].activityId }, dailyEvaluation: null, resultsViewedAt: null, ...over } });
const cut = (id, plan, over = {}) => day(id, 'interrupted', plan, { interruptedReason: INTERRUPTED_REASON, ...over });

describe('todayState', () => {
  const three = (s1, s2, s3) => [row(1, 'a', s1, s1 === 'completed' ? 'S1' : null), row(2, 'b', s2, s2 === 'aborted' ? 'S2' : null), row(3, 'c', s3)];
  it('nothing recorded today: normal', () => expect(todayState([], DAY)).toEqual({ state: 'normal' }));
  it('a completed day record of today: done (it beats everything else)', () => {
    expect(todayState([day('F1', 'completed', three('completed', 'completed', 'completed'))], DAY).state).toBe('done');
    expect(todayState([cut('F2', three('completed', 'aborted', 'not_run')), day('F1', 'completed', three('completed', 'completed', 'completed'))], DAY).state).toBe('done');
  });
  it('a completed day of ANOTHER day does not count', () => {
    expect(todayState([{ ...day('F1', 'completed', three('completed', 'completed', 'completed')), data: { ...day('F1', 'completed', three('completed', 'completed', 'completed')).data, day: '2026-12-09' } }], DAY).state).toBe('normal');
  });
  it('cut off by a closed tab with an activity cut midway: resume, at the first row not completed (the interrupted one is NOT counted as completed)', () => {
    const r = todayState([cut('F1', three('completed', 'aborted', 'not_run'))], DAY);
    expect(r.state).toBe('resume');
    expect(r.next).toMatchObject({ order: 2, activityId: 'b' });
  });
  it('cut off between activities (some completed, the rest not run): resume at the next one', () => {
    expect(todayState([cut('F1', three('completed', 'not_run', 'not_run'))], DAY).next.order).toBe(2);
  });
  it('a failed activity counts as tried and is skipped; nothing left = normal', () => {
    expect(todayState([cut('F1', three('completed', 'failed', 'aborted'))], DAY).next.order).toBe(3);
    expect(todayState([cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'failed')])], DAY).state).toBe('normal');
  });
  it('a deliberate exit (처음으로 / 중단: no interruptedReason, or status aborted) is NOT resumable: the list stays as it is', () => {
    expect(todayState([day('F1', 'interrupted', three('completed', 'aborted', 'not_run'))], DAY).state).toBe('normal');
    expect(todayState([day('F1', 'aborted', three('completed', 'aborted', 'not_run'))], DAY).state).toBe('normal');
  });
  it('closed before anything ran (nothing completed, nothing cut midway): normal', () => {
    expect(todayState([cut('F1', three('not_run', 'not_run', 'not_run'))], DAY).state).toBe('normal');
  });
  it('only the NEWEST day record of the day decides', () => {
    const older = cut('F1', three('completed', 'aborted', 'not_run'));
    const newer = day('F2', 'aborted', three('not_run', 'not_run', 'not_run'), { startedAt: `${DAY}T05:00:00.000Z` });
    expect(todayState([older, newer], DAY).state).toBe('normal');
  });
});

describe('recovery turns a closed tab into the resume state', () => {
  it('an in_progress day with a session checkpoint becomes interrupted; the activity row points at the cut session, the rest is not_run', async () => {
    const storage = createMemoryStorage();
    await storage.saveRecord(day('F1', 'in_progress', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'pending'), row(3, 'c', 'pending')]));
    await storage.saveRecord({ id: 'rec-S2', userId: 'P1', activityId: 'b', sessionId: 'S2', kind: 'session', recordedAt: `${DAY}T03:10:00.000Z`, mode: 'regular', data: { status: 'in_progress', flow: { dailySessionId: 'F1', order: 2 } } });
    await recoverAbandoned(storage, 'P1', 'regular');
    const r = todayState(await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' }), DAY);
    expect(r.state).toBe('resume');
    expect(r.next).toMatchObject({ order: 2, status: 'aborted', sessionId: 'S2' });
    expect(r.record.data.plan.map((p) => p.status)).toEqual(['completed', 'aborted', 'not_run']);
  });
});

describe('runSession with resume', () => {
  const ui = () => ({ showActivityStart: async () => {}, showBlockEnd: async () => {}, askParticipation: async () => 4, askDailyEvaluation: async () => 'ok', showResultsReady: async () => {}, showResults: async () => {} });
  it('reopens the SAME day record: completed rows untouched and not run again, the cut one and the rest run from their start, then the day is completed', async () => {
    const storage = createMemoryStorage();
    const old = cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'aborted', 'S2'), row(3, 'c', 'not_run')]);
    await storage.saveRecord(old);
    const ran = []; const seen = [];
    const out = await runSession({
      mode: 'regular', userId: 'P1', storage, resume: old, ui: { ...ui(), showActivityStart: async (i) => { seen.push(i.activityId); } },
      entries: old.data.plan.map((p) => ({ activityId: p.activityId, volume: { blocks: 2, itemsPerBlock: 1 } })), nameOf: (id) => id,
      prepare: async (e) => ({ volume: e.volume, estimatedSeconds: 60 }), rng: () => 0,
      runEntry: async (entry, prepared, hooks) => { ran.push([entry.activityId, hooks.extraData.flow]); return { record: { data: { evaluation: { participation: 3 } } }, aborted: false, sessionId: `N-${entry.activityId}` }; },
    });
    expect(out.status).toBe('completed');
    expect(out.flowId).toBe('F1');
    expect(ran).toEqual([['b', { dailySessionId: 'F1', order: 2 }], ['c', { dailySessionId: 'F1', order: 3 }]]); // 'a' is not run again
    expect(seen).toEqual(['b', 'c']);
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    expect(days).toHaveLength(1); // no second day record
    const d = days[0].data;
    expect(d.status).toBe('completed');
    expect(d.interruptedReason).toBeUndefined();
    expect(d.plan.map((p) => [p.status, p.sessionId])).toEqual([['completed', 'S1'], ['completed', 'N-b'], ['completed', 'N-c']]);
    expect(d.plan[1].previousSessionIds).toEqual(['S2']); // the old partial session stays on record
    expect(d.resumes).toHaveLength(1);
    expect(d.resumes[0].fromOrder).toBe(2);
    expect(todayState(days, DAY).state).toBe('done'); // back to state 1
  });
  it('a resumed run that is left again by the participant ends as a normal (deliberate) exit: not resumable a second time', async () => {
    const storage = createMemoryStorage();
    const old = cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'aborted', 'S2')]);
    await storage.saveRecord(old);
    const out = await runSession({
      mode: 'regular', userId: 'P1', storage, resume: old, ui: ui(), entries: old.data.plan.map((p) => ({ activityId: p.activityId })), nameOf: (id) => id,
      prepare: async () => ({ volume: { blocks: 1, itemsPerBlock: 1 }, estimatedSeconds: 60 }), rng: () => 0,
      runEntry: async () => ({ record: { data: {} }, aborted: true, sessionId: 'N' }),
    });
    expect(out.status).toBe('aborted');
    expect(todayState(await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' }), DAY).state).toBe('normal');
  });
});
