import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import texts from '../../src/config/flowTexts.json';
import behaviorsConfig from '../../src/config/flowBehaviors.json';
import { runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { FLOW_KIND, dayOf, homeSummary, newFlowRecord, recordsList, recoverAbandoned } from '../../src/flow/flowRecords.js';
import { activityEndMessage, createRewardPicker } from '../../src/flow/rewards.js';
import { estimateMinutes, flowBehaviorsFor, runSession } from '../../src/flow/sessionFlow.js';

// ---- fakes: a tiny activity (blocks of one problem), a runEntry that uses the REAL framework, and a UI that records every screen
const tinyActivity = (id, blocks) => ({
  id,
  blockCount: () => blocks,
  async runBlock(ctx, b) { await ctx.runProblem(`p${b}`, async () => {}); ctx.completeTrial(); },
});

function harness({ mode = 'regular', userId = mode === 'regular' ? 'P001' : mode.toUpperCase(), storage = createMemoryStorage(), ui: uiOver = {}, blocks = 2, ids = ['voice_reaction', 'instruction_key'], signal, throwOn = null } = {}) {
  const log = [];
  const ctxs = [];
  let n = 0;
  const entries = ids.map((activityId) => ({ activityId }));
  const ui = {
    showActivityStart: async (info) => { log.push(['start', info.activityId, info.index, info.blocks, info.minutes]); },
    showBlockEnd: async (info) => { log.push(['blockEnd', info.activityName, info.completed, info.total, info.last, info.message]); },
    askParticipation: async ({ name }) => { log.push(['participation', name]); return 4; },
    askDailyEvaluation: async () => { log.push(['daily']); return '오늘은 괜찮았어요'; },
    showResultsReady: async () => { log.push(['resultsReady']); },
    showResults: async (cards) => { log.push(['results', cards.map((c) => `${c.name}:${c.text}`)]); },
    ...uiOver,
  };
  const run = () => runSession({
    mode, userId, entries, preference: mode === 'regular' ? { todays: ids, chosen: ids[0] } : null, storage, ui, signal,
    nameOf: (id) => ({ voice_reaction: '목소리 반응하기', instruction_key: '지시키 누르기' }[id] ?? id),
    prepare: async () => ({ volume: { blocks, itemsPerBlock: 1 }, estimatedSeconds: 250 }),
    rng: () => 0, newId: () => `FLOW${mode === 'regular' ? '' : `-${mode}-`}${(n += 1)}`,
    runEntry: async (entry, prepared, hooks) => {
      if (throwOn === entry.activityId) throw new Error('boom');
      return runActivity({
        activity: tinyActivity(entry.activityId, prepared.volume.blocks),
        services: { clock: { now: () => 1000 }, storage, ui: { blockEnd: hooks.blockEnd }, doc: undefined, win: undefined },
        identity: { userId, mode }, signal: hooks.signal, extraData: hooks.extraData, onContext: (c) => ctxs.push(c),
        beforeSave: async ({ aborted }) => hooks.evaluate?.({ aborted }),
      });
    },
  });
  return { run, log, storage, ctxs, ui };
}

describe('a full regular session: the legacy order of screens', () => {
  it('start -> blocks (reward, then the activity end message) -> participation, for each activity; then daily evaluation, all-done, results', async () => {
    const h = harness();
    const out = await h.run();
    expect(out).toMatchObject({ status: 'completed', aborted: false, failed: false });
    const kinds = h.log.map((l) => l[0]);
    expect(kinds).toEqual([
      'start', 'blockEnd', 'blockEnd', 'participation',
      'start', 'blockEnd', 'blockEnd', 'participation',
      'daily', 'resultsReady', 'results',
    ]);
    expect(h.log[0]).toEqual(['start', 'voice_reaction', 0, 2, 5]); // 250 s -> "약 5분" (rounded up)
    expect(h.log[4].slice(1, 3)).toEqual(['instruction_key', 1]);
  });

  it('block rewards: non-last blocks get one of the five legacy messages with the block number, never the same twice in a row; the last block gets the end message', async () => {
    const h = harness({ blocks: 3 });
    await h.run();
    const ends = h.log.filter((l) => l[0] === 'blockEnd');
    const middle = ends.filter((l) => !l[4]);
    expect(middle).toHaveLength(4); // 2 per activity
    const rewards = texts.blockEnd.rewardMessages;
    for (const l of middle) expect(rewards.map((m) => m.replace('{M}', String(l[2])))).toContain(l[5]);
    // the picker is shared by the whole session: consecutive rewards differ even across activities
    for (let i = 1; i < middle.length; i += 1) expect(middle[i][5].replace(/\d+번째/, '') === middle[i - 1][5].replace(/\d+번째/, '')).toBe(false);
    for (const l of ends.filter((x) => x[4])) expect(l[5]).toBe(`${l[1]} 활동을 마쳤습니다. 수고하셨습니다.`);
    expect(ends.filter((x) => x[4])).toHaveLength(2);
  });

  it('records: one record per activity with data.evaluation (raw) and data.flow, plus ONE flow record with the plan, preference and daily evaluation', async () => {
    const h = harness();
    await h.run();
    const sessions = await h.storage.getRecords({ kind: 'session' });
    expect(sessions).toHaveLength(2);
    for (const r of sessions) {
      expect(r).toMatchObject({ userId: 'P001', mode: 'regular', partial: false, completedTrials: 2 });
      expect(r.data.evaluation).toEqual({ participation: 4 });
      expect(r.data.flow.dailySessionId).toBe('FLOW1');
    }
    expect(sessions.map((r) => r.data.flow.order).sort()).toEqual([1, 2]);
    const flows = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({ id: 'FLOW1', userId: 'P001', mode: 'regular', activityId: 'daily_flow' });
    expect(flows[0].data).toMatchObject({ status: 'completed', preference: { chosen: 'voice_reaction' }, dailyEvaluation: { text: '오늘은 괜찮았어요' } });
    expect(flows[0].data.resultsViewedAt).not.toBeNull();
    expect(flows[0].data.plan.map((p) => [p.activityId, p.status, p.participation, p.plannedBlocks])).toEqual([['voice_reaction', 'completed', 4, 2], ['instruction_key', 'completed', 4, 2]]);
    expect(flows[0].data.plan.map((p) => p.sessionId).sort()).toEqual(sessions.map((r) => r.sessionId).sort());
  });

  it('only raw answers are stored: no score fields anywhere in the evaluation or flow data', async () => {
    const h = harness();
    await h.run();
    const text = JSON.stringify(await h.storage.getRecords({}));
    expect(text).not.toMatch(/"(score|percent|accuracy|total)[A-Za-z_]*"\s*:/i);
  });

  it('the result cards carry no score: only the activity name and "완료"', async () => {
    const h = harness();
    await h.run();
    expect(h.log.find((l) => l[0] === 'results')[1]).toEqual(['목소리 반응하기:완료', '지시키 누르기:완료']);
  });
});

describe('modes differ only through the flags in flowBehaviors.json (legacy: regular = test = demo; check is web-only)', () => {
  it('regular, test and demo run the same screens; check has start and block-end screens only', async () => {
    const seq = {};
    for (const mode of ['regular', 'test', 'demo', 'check']) {
      const h = harness({ mode, ids: ['voice_reaction'] });
      await h.run();
      seq[mode] = h.log.map((l) => l[0]);
    }
    const full = ['start', 'blockEnd', 'blockEnd', 'participation', 'daily', 'resultsReady', 'results'];
    expect(seq.regular).toEqual(full);
    expect(seq.test).toEqual(full);
    expect(seq.demo).toEqual(full);
    expect(seq.check).toEqual(['start', 'blockEnd', 'blockEnd']);
  });
  it('the flags: preference only in regular; regular ends at home, the others at the start screen', () => {
    expect(Object.keys(behaviorsConfig.modes).sort()).toEqual(['check', 'demo', 'regular', 'test']);
    expect(flowBehaviorsFor('regular')).toMatchObject({ preferenceScreen: true, endsAt: 'home' });
    for (const m of ['test', 'demo', 'check']) expect(flowBehaviorsFor(m)).toMatchObject({ preferenceScreen: false, endsAt: 'start' });
    expect(() => flowBehaviorsFor('nope')).toThrow(TypeError);
  });
  it('check mode saves no evaluation and no daily text', async () => {
    const h = harness({ mode: 'check', ids: ['voice_reaction'] });
    await h.run();
    const [rec] = await h.storage.getRecords({ kind: 'session' });
    expect(rec.data.evaluation).toBeUndefined();
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.dailyEvaluation).toBeNull();
    expect(flow.data.status).toBe('completed');
  });
  it('mode separation: records of one mode are never returned for another, and the user ids are the mode ids', async () => {
    const storage = createMemoryStorage();
    for (const mode of ['regular', 'test', 'demo', 'check']) await harness({ mode, storage, ids: ['voice_reaction'] }).run();
    for (const [mode, userId] of [['regular', 'P001'], ['test', 'TEST'], ['demo', 'DEMO'], ['check', 'CHECK']]) {
      const rows = await storage.getRecords({ mode });
      expect(rows.length).toBeGreaterThanOrEqual(2); // the activity record and the flow record
      for (const r of rows) expect(r).toMatchObject({ mode, userId });
    }
    expect(await storage.getRecords({ mode: 'test', userId: 'P001' })).toEqual([]);
  });
});

describe('abort and failure paths', () => {
  it('the 중단 path: aborting at a block end saves a partial record, skips the rest, asks nothing more', async () => {
    let h;
    h = harness({ blocks: 3, ui: { showBlockEnd: async (info) => { h.log.push(['blockEnd', info.completed]); h.ctxs[0].abort(); return new Promise(() => {}); } } });
    const out = await h.run();
    expect(out).toMatchObject({ status: 'aborted', aborted: true });
    expect(h.log.map((l) => l[0])).toEqual(['start', 'blockEnd']); // no second activity, no participation, no daily evaluation, no results
    const [rec] = await h.storage.getRecords({ kind: 'session' });
    expect(rec).toMatchObject({ partial: true, completedTrials: 1 });
    expect(rec.data.status).toBe('aborted');
    expect(rec.data.evaluation).toBeUndefined();
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.status).toBe('aborted');
    expect(flow.data.plan.map((p) => p.status)).toEqual(['aborted', 'not_run']);
    expect(flow.data.dailyEvaluation).toBeNull();
  });
  it('the flow signal ends the session between screens: the flow record says interrupted and the waiting screen is released', async () => {
    const ctl = new AbortController();
    const h = harness({ signal: ctl.signal, ui: { showActivityStart: () => new Promise(() => {}) } });
    const pending = h.run();
    await new Promise((r) => setTimeout(r, 0));
    ctl.abort(new (await import('../../src/activities/framework/clock.js')).SessionAbortError('test'));
    const out = await pending;
    expect(out).toMatchObject({ status: 'interrupted', aborted: true });
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.status).toBe('interrupted');
    expect(flow.data.plan.map((p) => p.status)).toEqual(['not_run', 'not_run']);
  });
  it('an activity that throws ends the session as failed, keeps the error text, and runs nothing after it', async () => {
    const h = harness({ throwOn: 'voice_reaction' });
    const out = await h.run();
    expect(out).toMatchObject({ status: 'failed', failed: true });
    expect(h.log.map((l) => l[0])).toEqual(['start']);
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.plan.map((p) => p.status)).toEqual(['not_run', 'not_run']);
    expect(flow.data.plan[0].error).toBe('boom');
  });
  it('an unfinished day-session (tab closed) is marked interrupted the next time; other users, modes and the running one are left alone', async () => {
    const storage = createMemoryStorage();
    const mk = (id, userId, mode) => newFlowRecord({ id, userId, mode, plan: [{ activityId: 'voice_reaction', name: 'x' }, { activityId: 'instruction_key', name: 'y' }] });
    for (const r of [mk('A', 'P001', 'regular'), mk('B', 'P002', 'regular'), mk('C', 'TEST', 'test'), mk('D', 'P001', 'regular')]) await storage.saveRecord(r);
    expect(await recoverAbandoned(storage, 'P001', 'regular', { exceptId: 'D' })).toBe(1);
    const by = Object.fromEntries((await storage.getRecords({ kind: FLOW_KIND })).map((r) => [r.id, r.data.status]));
    expect(by).toEqual({ A: 'interrupted', B: 'in_progress', C: 'in_progress', D: 'in_progress' });
    const [a] = await storage.getRecords({ ids: ['A'] });
    expect(a.data.plan.map((p) => p.status)).toEqual(['not_run', 'not_run']);
    expect(await recoverAbandoned(storage, 'P001', 'regular', { exceptId: 'D' })).toBe(0); // idempotent
  });
});

describe('texts are copied from the legacy app without edits', () => {
  const legacy = readFileSync('legacy_python/core/integration/config.py', 'utf-8');
  it('block reward messages and the activity end message equal the legacy config', () => {
    const block = legacy.match(/BLOCK_REWARD_MESSAGES = \(([\s\S]*?)\n\)/)[1];
    const messages = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(texts.blockEnd.rewardMessages).toEqual(messages);
    expect(texts.blockEnd.activityEnd).toBe(legacy.match(/ACTIVITY_END_MESSAGE = "([^"]+)"/)[1]);
  });
  it('participation question and face names equal the legacy screen', () => {
    const screens = readFileSync('legacy_python/ui/flow/screens.py', 'utf-8');
    expect(texts.participation.question).toBe(screens.match(/PARTICIPATION_QUESTION = "([^"]+)"/)[1]);
    const names = [...screens.matchAll(/\(\d, "[a-z_]+", "([^"]+)"\)/g)].map((m) => m[1]);
    expect(texts.participation.faces.map((f) => f.name)).toEqual(names);
    expect(texts.dailyEvaluation.title).toBe('오늘의 활동 평가하기');
    expect(screens).toContain(texts.resultsReady.title);
  });
  it('the reward picker never repeats and fills in the block number', () => {
    const picker = createRewardPicker({ rng: Math.random });
    let last = null;
    for (let i = 1; i <= 300; i += 1) {
      const m = picker.pick(i);
      expect(m).toContain(`${i}`);
      expect(m).not.toBe(last);
      last = m;
    }
    expect(() => createRewardPicker({ messages: ['only one'] })).toThrow(RangeError);
    expect(activityEndMessage('청기백기')).toBe('청기백기 활동을 마쳤습니다. 수고하셨습니다.');
  });
  it('about N minutes is rounded up, at least 1', () => {
    expect([estimateMinutes(0), estimateMinutes(30), estimateMinutes(60), estimateMinutes(61), estimateMinutes(299)]).toEqual([1, 1, 1, 2, 5]);
  });
});

describe('home and my records (no scores)', () => {
  const rec = (day, statuses, startedAt = `${day}T09:00:00.000Z`) => ({ id: `${day}-${statuses.join('')}`, data: { day, status: 'completed', startedAt, plan: statuses.map((status) => ({ status })) } });
  it('today count, streak and the week dots', () => {
    const rows = [rec('2026-11-19', ['completed', 'completed', 'aborted']), rec('2026-11-18', ['completed']), rec('2026-11-17', ['completed']), rec('2026-11-15', ['completed'])];
    const s = homeSummary(rows, '2026-11-19');
    expect(s).toMatchObject({ todayCompleted: 2, streak: 3 });
    expect(s.week.map((d) => d.participated)).toEqual([false, false, true, false, true, true, true]);
    expect(homeSummary(rows, '2026-11-20').streak).toBe(3); // nothing yet today: the streak counts from yesterday
    expect(homeSummary([], '2026-11-19')).toMatchObject({ todayCompleted: 0, streak: 0 });
  });
  it('the records list is newest first and shows the completed count', () => {
    const list = recordsList([rec('2026-11-17', ['completed']), rec('2026-11-19', ['completed', 'completed'])]);
    expect(list.map((r) => [r.day, r.completed])).toEqual([['2026-11-19', 2], ['2026-11-17', 1]]);
    expect(dayOf(new Date(2026, 10, 9))).toBe('2026-11-09');
  });
});
