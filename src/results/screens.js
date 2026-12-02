// The participant's 결과 tab: dates with a completed day, one day in a table or a chart view, and the trend over the days. Draws only what
// getVisibleResults / getVisibleTrend return (a switched-off section is absent from them, so nothing here hints at it).
import { h } from '../ui/dom.js';
import { MARKER_NAME, barChart, colorOf, lineChart, markerOf } from './charts.js';
import { RESULT_TEXTS as T } from './visibility.js';

const wrap = (table) => h('div', { class: 'table-wrap' }, table);
const simpleTable = (caption, head, rows, cls = '') => wrap(h('table', { class: `results-table ${cls}`.trim() }, h('caption', {}, caption),
  h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
const fallback = (label, node) => h('details', { class: 'chart-fallback' }, h('summary', {}, label), node);

export function createResultsScreens({ frame }) {
  const state = { view: 'table' };

  function viewSwitch(redraw) {
    const b = (key, label) => h('button', { type: 'button', class: `view-${key}`, 'aria-pressed': String(state.view === key), onclick: () => { state.view = key; redraw(); } }, label);
    return h('div', { class: 'view-switch', role: 'group', 'aria-label': '보기 방식' }, b('table', T.tableView), b('chart', T.chartView));
  }
  const footnote = (f) => h('p', { class: 'results-footnote note' }, [f.settingsVersion !== null && f.settingsVersion !== undefined ? `${T.settingsNote} ${f.settingsVersion}` : null, f.example ? T.exampleNote : null].filter(Boolean).join(' · '));

  function activityBlock(sec) {
    const rows = sec.cards.map((c) => [c.name, c.failed ? T.noRecord : c.text + (c.example ? ` (${c.note})` : '')]); // an activity that errored has no record: never a 0
    if (state.view === 'table') return h('section', { class: 'results-section results-activity' }, h('h3', {}, '활동 점수'), simpleTable('활동 점수', ['활동', '결과'], rows));
    const ok = sec.cards.filter((c) => c.status === 'ok');
    return h('section', { class: 'results-section results-activity' }, h('h3', {}, '활동 점수'), ok.length ? barChart({ items: ok.map((c) => ({ label: c.name, value: c.value })), title: '활동 점수' }) : h('p', { class: 'empty-chart note' }, T.noChart),
      fallback('표로 보기', simpleTable('활동 점수', ['활동', '결과'], rows)));
  }
  function elementBlock(sec) {
    const rows = sec.items.map((i) => [i.name, i.status === 'ok' ? String(Math.round(i.value)) : '계산할 수 없어요']);
    const ok = sec.items.filter((i) => i.status === 'ok');
    return h('section', { class: 'results-section results-elements' }, h('h3', {}, '요소 점수'), h('p', { class: 'note' }, T.elementsNote),
      state.view === 'table' ? simpleTable('요소 점수', ['요소', '점수'], rows) : [ok.length ? barChart({ items: ok.map((i) => ({ label: i.name, value: i.value })), title: '요소 점수' }) : h('p', { class: 'empty-chart note' }, T.noChart), fallback('표로 보기', simpleTable('요소 점수', ['요소', '점수'], rows))]);
  }
  function speedBlock(sec) {
    const rows = sec.activities.map((a) => [a.name, `${a.mean} ${T.ms}${a.approx ? ` (${T.approx})` : ''}`, a.sd === null ? '-' : `${a.sd} ${T.ms}`, a.n]);
    return h('section', { class: 'results-section results-speed' }, h('h3', {}, '처리 속도'), h('p', { class: 'note' }, T.speedNote),
      sec.overall ? h('p', { class: 'speed-overall' }, `평균 ${sec.overall.mean} ${T.ms} (변동 ${sec.overall.sd ?? '-'} ${T.ms}, ${sec.overall.n}회)`) : null,
      state.view === 'table' ? simpleTable('처리 속도', ['활동', '평균', '변동(SD)', '횟수'], rows)
        : [sec.activities.length ? barChart({ items: sec.activities.map((a) => ({ label: `${a.name}${a.approx ? ` (${T.approx})` : ''}`, value: a.mean, valueText: `${a.mean}` })), max: Math.max(1000, ...sec.activities.map((a) => a.mean)), title: '평균 반응 시간(ms)' }) : h('p', { class: 'empty-chart note' }, T.noChart), fallback('표로 보기', simpleTable('처리 속도', ['활동', '평균', '변동(SD)', '횟수'], rows))]);
  }

  /** One day. `result` = getVisibleResults(...). */
  function showDay({ result, back }) {
    const redraw = () => showDay({ result, back });
    const s = result.sections;
    frame(h('div', { class: 'results-screen' },
      h('button', { type: 'button', class: 'back link', onclick: back }, T.back), h('h2', {}, `${result.day ?? ''} ${T.title}`),
      !result.hasAny ? h('p', { class: 'empty' }, T.nothingToShow) : [viewSwitch(redraw), s.activityScores ? activityBlock(s.activityScores) : null, s.elementScores ? elementBlock(s.elementScores) : null, s.processingSpeed ? speedBlock(s.processingSpeed) : null],
      result.hasAny ? footnote(result.footnote) : null));
  }

  function trendBlock(trend, kind, title, unit, yMax) {
    const series = trend.series[kind]; if (!series) return null;
    const legend = h('ul', { class: 'chart-legend' }, series.map((s, i) => h('li', {}, h('span', { class: 'legend-mark', style: `color:${colorOf(i)}`, 'aria-hidden': 'true' }, MARKER_NAME[markerOf(i)]), ` ${s.name}`)));
    const rows = trend.days.map((d) => [d, ...series.map((s) => { const p = s.points.find((x) => x.day === d); return p ? `${Math.round(p.value)}${unit}` : '-'; })]);
    const tbl = simpleTable(title, ['날짜', ...series.map((s) => s.name)], rows, 'trend-table');
    return h('section', { class: `results-section results-trend trend-${kind}` }, h('h3', {}, title),
      state.view === 'table' ? tbl : [lineChart({ days: trend.days, series, yMax, title, unit }), legend, fallback('표로 보기', tbl)]);
  }

  /**
   * @param {{days: Array<{id, day}>, unfinishedToday: boolean, trend: object|null, onDay(id), back()}} o
   */
  function showList({ days, unfinishedToday, trend, onDay, back }) {
    const redraw = () => showList({ days, unfinishedToday, trend, onDay, back });
    frame(h('div', { class: 'results-screen' },
      h('button', { type: 'button', class: 'back link', onclick: back }, T.back), h('h2', {}, T.title),
      unfinishedToday ? h('p', { class: 'results-incomplete', role: 'status' }, T.incompleteToday) : null,
      days.length === 0 ? (unfinishedToday ? null : h('p', { class: 'empty' }, T.noDays)) : h('ul', { class: 'list results-days' }, days.map((d) => h('li', {}, h('button', { type: 'button', class: 'results-day', 'data-day': d.day, onclick: () => onDay(d.id) }, d.day)))),
      trend ? [viewSwitch(redraw), trendBlock(trend, 'activityScores', '활동 점수 변화', '', 100), trendBlock(trend, 'elementScores', '요소 점수 변화', '', 100),
        trendBlock(trend, 'processingSpeed', '평균 반응 시간 변화(ms)', ' ms', Math.max(1000, ...(trend.series.processingSpeed?.[0]?.points.map((p) => p.value) ?? [0]))), footnote(trend.footnote)] : null));
  }
  return { showDay, showList };
}
