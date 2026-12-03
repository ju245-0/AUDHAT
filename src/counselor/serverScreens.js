// Counselor screens connected to the server (B2a). Plain DOM, Korean. Records come read-only from the server (serverData.js); nothing here changes a record.
// Numbers are computed now with buildReport (src/report/buildReport.js) from the raw records + the settings version the counselor picked. Exclusion marks only
// change what the REPORT counts, never a stored record. The counselor sees everything: `resultVisibility` is for the participant screens only.
import { h } from '../ui/dom.js';
import { buildReport } from '../report/buildReport.js';
import { createReportScreens } from '../report/screens.js';
import { KST_OFFSET_MINUTES, periodRange } from './data.js';
import { rawCsv, scoresCsv } from './csvExport.js';
import { showSubjectFrame } from './frame/screens.js';

const OWNER_KO = { DESIGNER: '설계자', SYSTEM: '시스템', CONFIG: '내장 기본값' };
const dateOf = (iso) => (iso ? iso.slice(0, 10) : '-');
/** A settings entry as a short Korean label. */
export const settingsLabel = (u) => (u.ownerType === 'CONFIG' || u.version === null || u.version === undefined ? OWNER_KO.CONFIG : `${OWNER_KO[u.ownerType] ?? u.ownerType} 설정 버전 ${u.version}`);
const pickKey = (u) => `${u.ownerType}:${u.version}`;

/**
 * @param {object} o
 * @param {Function} o.frame
 * @param {object} o.data      createServerCounselorData
 * @param {(id) => string} o.nameOf
 * @param {Function} o.download   (text, filename) => void
 * @param {Function} o.print      () => void    the browser's print dialog ("PDF로 저장")
 * @param {() => string} o.now
 * @param {Function} [o.back]     leave the counselor area (to the role chooser) or null
 */
export function createServerCounselorScreens({ frame, data, nameOf, download, print = () => globalThis.print(), now = () => new Date().toISOString(), back = null, hasBack = () => true }) {
  const reportScreens = createReportScreens({ frame });
  const states = new Map(); // subject code -> { period, custom, pick, applyExclusions, reasonFor }
  const newUi = () => ({ tab: 'records', groupId: null, activity: 'all', section: 'overview', which: 0, trial: 0, vt: 0, view: 'active', period: 'all', month: null, sub: 'activity', on: {} });
  const stateOf = (code) => { if (!states.has(code)) states.set(code, { pick: null, applyExclusions: true, reasonFor: null, message: '', ui: newUi() }); return states.get(code); };

  const failure = (e, retry, backFn) => frame(
    backFn ? h('button', { type: 'button', class: 'back link', onclick: backFn }, '← 돌아가기') : null,
    h('p', { class: 'error-fact', role: 'alert' }, e?.message || '불러오지 못했어요'),
    h('button', { type: 'button', class: 'retry', onclick: retry }, '다시 시도'));

  // ---------------------------------------------------------------- 1. linked subjects
  async function showList() {
    let subjects;
    try { subjects = await data.subjects(); } catch (e) { failure(e, showList, hasBack() ? back : null); return; }
    frame(
      back && hasBack() ? h('button', { type: 'button', class: 'back link', onclick: back }, '← 다른 화면으로') : null,
      h('h2', {}, '상담가 화면'),
      h('p', { class: 'note' }, '연결된 참가자의 기록을 읽기만 할 수 있어요. 기록은 고치거나 지울 수 없고, 제외 표시와 메모만 남길 수 있어요.'),
      subjects.length === 0
        ? h('p', { class: 'empty counselor-empty' }, '아직 연결된 참가자가 없어요. 설계자나 관리자가 참가자를 연결하면 여기에 나타나요.')
        : h('ul', { class: 'list participants' }, subjects.map((s) => h('li', { class: 'card participant', 'data-code': s.code },
          h('span', { class: 'participant-info' }, h('strong', {}, s.code), ` · 기록 ${s.recordCount}개 · 마지막 활동 ${dateOf(s.lastRecordAt)} · 설정: ${s.settingsSource ? settingsLabel(s.settingsSource) : '-'}`),
          h('button', { type: 'button', class: 'participant-open', 'data-user': s.code, onclick: () => showSubject(s.code) }, '열기')))));
  }

  // ---------------------------------------------------------------- 2. one subject
  async function load(code, st, fresh = false) {
    const [records, log, settings] = await Promise.all([data.records(code, { fresh }), data.log(code), data.settings(code, st.pick)]);
    return { records, log, settings };
  }
  const excludedIds = (st, log) => (st.applyExclusions ? log.excludedRecordIds : []);
  const settingsPicker = (st, settings, again) => {
    const opts = [{ key: 'active', label: `지금 적용 중 · ${settingsLabel(settings.active)}`, pick: null }]
      .concat(settings.used.filter((u) => u.ownerType !== 'CONFIG' && u.version !== null && u.version !== undefined).map((u) => ({ key: pickKey(u), label: `${settingsLabel(u)} · 기록 ${u.records}개`, pick: { version: u.version, owner: u.ownerType } })));
    const current = st.pick ? pickKey({ ownerType: st.pick.owner, version: st.pick.version }) : 'active';
    return h('div', { class: 'settings-pick' },
      h('label', {}, '점수 계산에 쓸 설정 ', h('select', { class: 'settings-select', onchange: (e) => { st.pick = opts.find((o) => o.key === e.target.value)?.pick ?? null; again(); } },
        opts.map((o) => h('option', { value: o.key, selected: o.key === current }, o.label)))),
      h('p', { class: 'settings-used note', role: 'status' }, `이 화면의 점수는 ${settingsLabel(settings.selected.settingsUsed)}으로 계산했어요${settings.selected.document ? '' : ' (설정 문서가 없어 내장 기본값)'}.`));
  };

  async function showSubject(code) {
    const st = stateOf(code);
    let bundle; let subjects;
    try { [bundle, subjects] = await Promise.all([load(code, st), data.subjects()]); } catch (e) { failure(e, () => showSubject(code), showList); return; }
    const again = () => showSubject(code);
    const act = (fn) => async (...args) => { await fn(...args); again(); };
    showSubjectFrame({
      frame, code, subjects, bundle, st, ui: st.ui,
      hooks: {
        toList: showList, again, print: () => print(), openSubject: (c) => showSubject(c), report: () => showReport(code),
        settingsPicker: settingsPicker(st, bundle.settings, again), settingsLabel,
        exportScores: () => exportScores(code, st, bundle), exportRaw: () => exportRaw(code, st, bundle, null),
        exclude: act((recordId, reason) => data.exclude(code, recordId, reason)), revoke: act((recordId) => data.revoke(code, recordId)), addNote: act((text) => data.addNote(code, text)),
      },
    });
  }

  // ---------------------------------------------------------------- 3. report
  async function showReport(code, picked = null) {
    const st = stateOf(code);
    let bundle;
    try { bundle = await load(code, st); } catch (e) { failure(e, () => showReport(code, picked), () => showSubject(code)); return; }
    const { records, log, settings } = bundle;
    const range = picked ? periodRange({ kind: 'custom', from: picked.fromDate, to: picked.toDate }, now(), KST_OFFSET_MINUTES) : null;
    const model = buildReport({ records, settings: settings.selected.document, range: range ? { from: range.from, to: range.to } : null, now: now(), userId: code, excludedRecordIds: excludedIds(st, log) });
    const again = () => showReport(code, picked);
    const toggle = h('label', { class: 'toggle' }, h('input', { type: 'checkbox', class: 'toggle-exclusions', checked: st.applyExclusions, onchange: (e) => { st.applyExclusions = e.target.checked; again(); } }), ' 제외 표시 반영하기');
    const header = h('div', { class: 'report-extra' },
      h('p', { class: 'report-settings-used', role: 'status' }, `계산에 쓴 설정: ${settingsLabel(settings.selected.settingsUsed)}`),
      settingsPicker(st, settings, again),
      h('p', { class: 'report-corrections', role: 'status' }, st.applyExclusions ? `정정 ${model.corrections.count}건 반영 (제외한 세션 ${model.corrections.count}개를 뺀 값)` : `제외 표시를 반영하지 않은 값 (제외 표시 ${log.excludedRecordIds.length}개 있음)`),
      toggle,
      h('div', { class: 'small-row no-print' },
        h('button', { type: 'button', class: 'export-scores', onclick: () => exportScores(code, st, bundle, model) }, '점수 CSV'),
        h('button', { type: 'button', class: 'export-raw', onclick: () => exportRaw(code, st, bundle, range) }, '원자료 CSV'),
        h('button', { type: 'button', class: 'print-page', onclick: () => print() }, '인쇄 / PDF로 저장')));
    reportScreens.show({ model, range: picked, onRange: (r) => showReport(code, r), back: () => showSubject(code), extra: header });
  }

  function exportScores(code, st, bundle, model = null) {
    const m = model ?? buildReport({ records: bundle.records, settings: bundle.settings.selected.document, range: null, now: now(), userId: code, excludedRecordIds: excludedIds(st, bundle.log) });
    download(scoresCsv(m, { basis: settingsLabel(bundle.settings.selected.settingsUsed) }), `${code}_scores.csv`);
  }
  function exportRaw(code, st, bundle, range) {
    download(rawCsv(bundle.records, { range: range ? { from: range.from, to: range.to } : null, excludedRecordIds: bundle.log.excludedRecordIds, nameOf }), `${code}_raw.csv`);
  }

  return { showList, showSubject, showReport, states };
}
