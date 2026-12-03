// The participant's 결과 screen with two tabs: 날짜별 (one day: bar charts of that day's scores) and 추이 (lines over the completed days).
// Draws only what getVisibleResults / getVisibleTrend return (a switched-off section is absent from them, so nothing here hints at it).
// Every chart has a visually hidden table behind it for screen readers; there is no visible table toggle.
import { h } from '../ui/dom.js';
import { MARKER_NAME, barChart, colorOf, lineChart, markerOf } from './charts.js';
import { RESULT_TEXTS as T } from './visibility.js';

const NO_TREND = '아직 추이를 그릴 만한 날이 없어요';
const hiddenTable = (caption, head, rows, cls = '') => h('div', { class: 'vh' }, h('table', { class: `results-table ${cls}`.trim() }, h('caption', {}, caption),
  h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
const footnote = (f) => h('p', { class: 'results-footnote note' }, [f?.settingsVersion !== null && f?.settingsVersion !== undefined ? `${T.settingsNote} ${f.settingsVersion}` : null, f?.example ? T.exampleNote : null].filter(Boolean).join(' · '));

export function createResultsScreens({ frame }) {
  const state = { tab: 'day', dayId: null };

  // ------------------------------------------------------------ one day
  function activityBlock(sec) {
    const items = sec.cards.map((c) => (c.status === 'ok' ? { label: c.name, value: c.value } : { label: c.name, value: null, valueText: c.failed ? T.noRecord : c.text }));
    const rows = sec.cards.map((c) => [c.name, c.failed ? T.noRecord : c.text + (c.example ? ` (${c.note})` : '')]); // an activity that errored has no record: never a 0
    return h('section', { class: 'results-section results-activity' }, h('h3', {}, '활동 점수'), h('div', { class: 'chart-box' }, barChart({ items, title: '활동 점수' }), hiddenTable('활동 점수', ['활동', '결과'], rows)));
  }
  function elementBlock(sec) {
    const items = sec.items.map((i) => (i.status === 'ok' ? { label: i.name, value: i.value } : { label: i.name, value: null, valueText: '계산할 수 없어요' }));
    const rows = sec.items.map((i) => [i.name, i.status === 'ok' ? String(Math.round(i.value)) : '계산할 수 없어요']);
    return h('section', { class: 'results-section results-elements' }, h('h3', {}, '요소 점수'), h('p', { class: 'note' }, T.elementsNote),
      h('div', { class: 'chart-box' }, barChart({ items, title: '요소 점수' }), hiddenTable('요소 점수', ['요소', '점수'], rows)));
  }
  function speedBlock(sec) {
    const rows = sec.activities.map((a) => [a.name, `${a.mean} ${T.ms}${a.approx ? ` (${T.approx})` : ''}`, a.sd === null ? '-' : `${a.sd} ${T.ms}`, a.n]);
    const items = sec.activities.map((a) => ({ label: `${a.name}${a.approx ? ` (${T.approx})` : ''}`, value: a.mean, valueText: `${a.mean} ${T.ms}` }));
    return h('section', { class: 'results-section results-speed' }, h('h3', {}, '처리 속도'), h('p', { class: 'note' }, T.speedNote),
      sec.overall ? h('p', { class: 'speed-overall' }, `평균 ${sec.overall.mean} ${T.ms} (변동 ${sec.overall.sd ?? '-'} ${T.ms}, ${sec.overall.n}회)`) : null,
      sec.activities.length ? h('div', { class: 'chart-box' }, barChart({ items, max: Math.max(1000, ...sec.activities.map((a) => a.mean)), title: '평균 반응 시간(ms)', unit: ` ${T.ms}` }), hiddenTable('처리 속도', ['활동', '평균', '변동(SD)', '횟수'], rows)) : null);
  }
  function dayPanel(result) {
    if (!result?.complete) return h('p', { class: 'results-incomplete', role: 'status' }, result?.message ?? T.incompleteToday);
    const s = result.sections;
    return h('div', { class: 'results-day-body', 'data-day': result.day ?? '' },
      !result.hasAny ? h('p', { class: 'empty' }, T.nothingToShow) : [s.activityScores ? activityBlock(s.activityScores) : null, s.elementScores ? elementBlock(s.elementScores) : null, s.processingSpeed ? speedBlock(s.processingSpeed) : null],
      result.hasAny ? footnote(result.footnote) : null);
  }

  // ------------------------------------------------------------ trend
  /** One line chart with a checkbox per line (all on at first); the chart is redrawn in place when one is switched. */
  function lineSection(trend, kind, title, unit, yMax) {
    const series = trend.series[kind]; if (!series) return null;
    const on = new Set(series.map((s) => s.id));
    const holder = h('div', { class: 'chart-holder' });
    const draw = () => holder.replaceChildren(lineChart({ days: trend.days, series: series.filter((s) => on.has(s.id)), yMax, title, unit, colorIndex: (s) => series.indexOf(s) }));
    const legend = h('ul', { class: 'chart-legend' }, series.map((s, i) => h('li', {}, h('label', {},
      h('input', { type: 'checkbox', class: 'line-toggle', 'data-series': s.id, checked: true, onchange: (e) => { if (e.target.checked) on.add(s.id); else on.delete(s.id); draw(); } }),
      h('span', { class: 'legend-mark', style: `color:${colorOf(i)}`, 'aria-hidden': 'true' }, MARKER_NAME[markerOf(i)]), ` ${s.name}`))));
    draw();
    const rows = trend.days.map((d) => [d, ...series.map((s) => { const p = s.points.find((x) => x.day === d); return p ? `${Math.round(p.value)}${unit}${p.partial ? ' (일부만 마친 날)' : ''}` : '-'; })]);
    return h('section', { class: `results-section results-trend trend-${kind}` }, h('h3', {}, title), legend, h('div', { class: 'chart-box' }, holder, hiddenTable(title, ['날짜', ...series.map((s) => s.name)], rows, 'trend-table')));
  }
  function trendPanel(trend) {
    if (!trend || trend.days.length < 2) return h('p', { class: 'empty trend-empty' }, NO_TREND);
    const speedMax = Math.max(1000, ...(trend.series.processingSpeed?.[0]?.points.map((p) => p.value) ?? [0]));
    const anyPartial = Object.values(trend.series).some((list) => list.some((s) => s.points.some((p) => p.partial)));
    return h('div', { class: 'results-trend-body' }, lineSection(trend, 'activityScores', '활동 점수 변화', '', 100), lineSection(trend, 'elementScores', '요소 점수 변화', '', 100),
      lineSection(trend, 'processingSpeed', '평균 반응 시간 변화(ms)', ' ms', speedMax),
      anyPartial ? h('p', { class: 'note' }, '속이 빈 점은 활동을 일부만 마친 날이에요.') : null, footnote(trend.footnote));
  }

  /**
   * @param {{days: Array<{id, day}>, unfinishedToday: boolean, getDay(id): object, trend: object|null, trendEnabled: boolean, back(): void, dayId?: string, tab?: string}} o
   * `back` is only handed to the shell's fixed "이전 화면" button (the screen has its own `.back` link that the shell lifts into the header).
   */
  function showResults({ days, unfinishedToday, getDay, trend, trendEnabled, back, dayId = null, tab = null }) {
    state.tab = trendEnabled && tab === 'trend' ? 'trend' : 'day';
    state.dayId = days.some((d) => d.id === dayId) ? dayId : (days[0]?.id ?? null);
    const body = h('div', { class: 'results-body' });
    const dateBar = h('div', { class: 'results-dates', role: 'group', 'aria-label': '날짜 고르기' });
    const draw = () => {
      tabs.replaceChildren(...tabButtons());
      dateBar.hidden = state.tab !== 'day' || days.length === 0;
      dateBar.replaceChildren(...days.map((d) => h('button', { type: 'button', class: 'results-day', 'data-day': d.day, 'aria-pressed': String(d.id === state.dayId), onclick: () => { state.dayId = d.id; draw(); } }, d.day)));
      body.replaceChildren(state.tab === 'trend' ? trendPanel(trend) : (state.dayId ? dayPanel(getDay(state.dayId)) : (unfinishedToday ? null : h('p', { class: 'empty' }, T.noDays))));
    };
    const tabButton = (key, label, cls) => h('button', { type: 'button', class: `rtab ${cls}`, role: 'tab', 'aria-selected': String(state.tab === key), onclick: () => { state.tab = key; draw(); } }, label);
    const tabButtons = () => (trendEnabled ? [tabButton('day', '날짜별', 'rtab-day'), tabButton('trend', '추이', 'rtab-trend')] : []);
    const tabs = h('div', { class: 'results-tabs', role: 'tablist', 'aria-label': '결과 보기' });
    frame(h('div', { class: 'results-screen' },
      h('button', { type: 'button', class: 'back link', onclick: back }, T.back), h('h2', {}, T.title),
      unfinishedToday ? h('p', { class: 'results-incomplete', role: 'status' }, T.incompleteToday) : null,
      days.length === 0 && !trendEnabled ? (unfinishedToday ? null : h('p', { class: 'empty' }, T.noDays)) : [tabs, dateBar, body]));
    if (days.length > 0 || trendEnabled) draw();
  }
  return { showResults };
}
