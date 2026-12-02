// @vitest-environment jsdom
// The participant's results tab, drawn from getVisibleResults: list, unfinished today, table and chart views, errored activity, hidden sections.
import { beforeEach, describe, expect, it } from 'vitest';
import designerPreset from '../../src/config/designerPreset.json';
import { loadPreset } from '../../src/designer/seed.js';
import { createResultsScreens } from '../../src/results/screens.js';
import { completedDays, getVisibleResults, getVisibleTrend, todayUnfinished } from '../../src/results/visibleResults.js';

const preset = loadPreset(designerPreset).settings;
const unit = (id, tags, rt) => ({ id, tags, measures: { rt_ms: rt }, attrs: { trialId: id.split(':')[0] } });
const day = (id, date, plan) => ({ id, userId: 'S-0001', activityId: 'daily_flow', kind: 'flow', mode: 'regular', recordedAt: `${date}T00:30:00.000Z`, data: { status: 'completed', startedAt: `${date}T00:00:00.000Z`, day: date, plan } });
const sess = (dayId, date, activityId, n, units) => ({ id: `${dayId}-${n}`, userId: 'S-0001', activityId, sessionId: `${dayId}-s${n}`, kind: 'session', mode: 'regular', recordedAt: `${date}T00:10:00.000Z`, partial: false,
  data: { status: 'completed', flow: { dailySessionId: dayId, order: n }, units, raw: [], presented: [], settings: {} } });
const okPlan = [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed', sessionId: 'D1-s1' }, { order: 2, activityId: 'dictation', name: '받아 말하기', status: 'completed', sessionId: 'D1-s2' }];
const recs = (date, id = 'D1', plan = okPlan) => [day(id, date, plan), sess(id, date, 'cheongbaek_flags', 1, [unit('a:1', ['COR'], 500), unit('a:2', ['COR'], 700)]), sess(id, date, 'dictation', 2, [unit('b:1', ['COR'], 1200)])];
const settingsWith = (v) => ({ ...preset, resultVisibility: v });
const ALL = { activityScores: true, elementScores: true, processingSpeedMs: true, trend: true };
const frame = (...nodes) => { document.body.replaceChildren(...nodes.flat(Infinity).filter(Boolean)); };
const q = (s) => document.querySelector(s); const qa = (s) => [...document.querySelectorAll(s)];

let screens;
beforeEach(() => { document.body.innerHTML = ''; screens = createResultsScreens({ frame }); });

describe('list', () => {
  it('today unfinished: only the "finish all activities" message, no numbers, no table, no chart', () => {
    screens.showList({ days: [], unfinishedToday: true, trend: null, onDay() {}, back() {} });
    expect(q('.results-incomplete').textContent).toBe('오늘 활동을 모두 마치면 볼 수 있어요');
    expect(document.body.textContent).not.toMatch(/\d/);
    expect(q('table')).toBeNull(); expect(q('svg')).toBeNull();
  });
  it('completed days are buttons (newest first) and open the day; nothing at all gives the empty text', () => {
    const records = [...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2')];
    let opened = null;
    screens.showList({ days: completedDays(records), unfinishedToday: false, trend: null, onDay: (id) => { opened = id; }, back() {} });
    expect(qa('.results-day').map((b) => b.dataset.day)).toEqual(['2026-11-20', '2026-11-19']);
    qa('.results-day')[0].click(); expect(opened).toBe('D2');
    screens.showList({ days: [], unfinishedToday: false, trend: null, onDay() {}, back() {} });
    expect(q('.empty').textContent).toMatch(/아직 결과가 없어요/);
  });
  it('the trend is drawn (table first, chart on switch) only when the trend result is given', () => {
    const records = [...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2')];
    const trend = getVisibleTrend({ records, settings: settingsWith(ALL) });
    screens.showList({ days: completedDays(records), unfinishedToday: false, trend, onDay() {}, back() {} });
    expect(q('.results-trend table.trend-table')).not.toBeNull();
    q('.view-chart').click();
    expect(q('.results-trend svg')).not.toBeNull(); expect(q('.results-trend details.chart-fallback table')).not.toBeNull();
    screens.showList({ days: completedDays(records), unfinishedToday: false, trend: null, onDay() {}, back() {} });
    expect(q('.results-trend')).toBeNull();
  });
});

describe('one day', () => {
  const show = (flags, plan = okPlan) => {
    const records = recs('2026-11-20', 'D1', plan);
    const result = getVisibleResults({ dayRecord: records[0], records, settings: settingsWith({ ...flags, trend: false }) });
    screens.showDay({ result, back() {} });
    return result;
  };
  it('table view: a real table with a caption and row / column headers; the chart view has an svg and keeps a table fallback', () => {
    show(ALL);
    const t = q('.results-activity table');
    expect(t.querySelector('caption')).not.toBeNull(); expect(t.querySelectorAll('thead th[scope="col"]').length).toBeGreaterThan(1); expect(t.querySelectorAll('tbody th[scope="row"]').length).toBe(2);
    expect(q('.results-activity svg')).toBeNull();
    q('.view-chart').click();
    expect(q('.results-activity svg')).not.toBeNull(); expect(q('.results-activity details.chart-fallback table')).not.toBeNull();
    expect(q('.view-chart').getAttribute('aria-pressed')).toBe('true');
    q('.view-table').click();
    expect(q('.results-activity svg')).toBeNull(); expect(q('.results-activity table')).not.toBeNull();
  });
  it('switched-off sections are absent (no heading, no placeholder); the footnote shows the settings version', () => {
    show({ activityScores: true, elementScores: false, processingSpeedMs: false });
    expect(q('.results-activity')).not.toBeNull(); expect(q('.results-elements')).toBeNull(); expect(q('.results-speed')).toBeNull();
    expect(document.body.textContent).not.toMatch(/요소 점수|처리 속도|공개|꺼/);
    const records = recs('2026-11-20');
    screens.showDay({ result: getVisibleResults({ dayRecord: records[0], records, settings: { ...settingsWith(ALL), settingsVersion: 4 } }), back() {} });
    expect(q('.results-footnote').textContent).toMatch(/설정 버전 4/);
    expect(q('.results-speed')).not.toBeNull(); expect(q('.results-elements')).not.toBeNull();
  });
  it('an activity that errored shows "기록 없음" in the table (never 0) and has no bar in the chart', () => {
    const plan = [okPlan[0], { order: 2, activityId: 'dictation', name: '받아 말하기', status: 'failed', sessionId: null }];
    const records = [day('D1', '2026-11-20', plan), sess('D1', '2026-11-20', 'cheongbaek_flags', 1, [unit('a:1', ['COR'], 500)])];
    const result = getVisibleResults({ dayRecord: records[0], records, settings: settingsWith({ ...ALL, trend: false }) });
    screens.showDay({ result, back() {} });
    const row = qa('.results-activity tbody tr').find((r) => r.textContent.includes('받아 말하기'));
    expect(row.querySelector('td').textContent).toBe('기록 없음'); expect(row.textContent).not.toMatch(/\b0\b|0점/);
    q('.view-chart').click();
    expect(qa('.results-activity svg [data-label]').every((n) => !String(n.dataset.label).includes('받아 말하기'))).toBe(true);
    expect(q('.results-activity details table').textContent).toContain('기록 없음');
  });
  it('an incomplete day object gives no day screen content (nothing to draw but the message)', () => {
    const records = recs('2026-11-20').slice(0, 1);
    records[0].data.status = 'in_progress';
    const result = getVisibleResults({ dayRecord: records[0], records, settings: settingsWith(ALL) });
    expect(result.complete).toBe(false);
    expect(todayUnfinished(records, '2026-11-20')).toBe(true);
  });
});
