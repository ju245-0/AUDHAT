// Counselor screens connected to the server (B2a). Plain DOM, Korean. Records come read-only from the server (serverData.js); nothing here changes a record.
// Numbers are computed now with buildReport (src/report/buildReport.js) from the raw records + the settings version the counselor picked. Exclusion marks only
// change what the REPORT counts, never a stored record. The counselor sees everything: `resultVisibility` is for the participant screens only.
import { h } from '../ui/dom.js';
import { MODE_LABEL_KO } from '../modes/modes.js';
import { PERIOD_PRESETS } from '../scoring_v3/index.js';
import { buildReport } from '../report/buildReport.js';
import { createReportScreens } from '../report/screens.js';
import { STATUS_KO, KST_OFFSET_MINUTES, flowRows, inPeriod, participationText, periodRange, sessionRows } from './data.js';
import { rawCsv, scoresCsv } from './csvExport.js';
import { createCounselorScreens } from './screens.js';

const PERIODS = [['day', '1일', PERIOD_PRESETS.day], ['twoDays', '2일', PERIOD_PRESETS.twoDays], ['week', '1주', PERIOD_PRESETS.week]];
const OWNER_KO = { DESIGNER: '설계자', SYSTEM: '시스템', CONFIG: '내장 기본값' };
const timeOf = (iso) => (iso ?? '').replace('T', ' ').slice(0, 16);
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
  const view = { records: [] };
  // the existing session-detail screen reads from this tiny in-memory adapter (only the records already loaded from the server)
  const detailScreens = createCounselorScreens({
    frame, nameOf, download: () => {}, copyText: async () => {}, now,
    data: { offsetMinutes: KST_OFFSET_MINUTES, participants: async () => [], recordsOf: async () => view.records, allRecords: async () => view.records, recordById: async (id) => view.records.find((r) => r.id === id) ?? null, exportText: async () => '' },
  });
  const states = new Map(); // subject code -> { period, custom, pick, applyExclusions, reasonFor }
  const stateOf = (code) => { if (!states.has(code)) states.set(code, { period: 'week', custom: { from: '', to: '' }, pick: null, applyExclusions: true, reasonFor: null, message: '' }); return states.get(code); };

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
    view.records = records;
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
    let bundle;
    try { bundle = await load(code, st); } catch (e) { failure(e, () => showSubject(code), showList); return; }
    const { records, log, settings } = bundle;
    const range = st.period === 'custom' && st.custom.from && st.custom.to
      ? periodRange({ kind: 'custom', from: st.custom.from, to: st.custom.to }, now(), KST_OFFSET_MINUTES)
      : periodRange((PERIODS.find((p) => p[0] === st.period) ?? PERIODS[2])[2], now(), KST_OFFSET_MINUTES);
    const inRange = inPeriod(records, range);
    const sessions = sessionRows(inRange, KST_OFFSET_MINUTES);
    const flows = flowRows(inRange, KST_OFFSET_MINUTES);
    const days = [...new Set([...sessions.map((s) => s.day), ...flows.map((f) => f.day)])].sort();
    const excluded = new Set(log.excludedRecordIds);
    const exInfo = new Map(); // record id -> the entry that put it in the excluded state (author code, time, reason): shared by every linked counselor
    for (const n of log.notes) if (n.entryType === 'exclusion') exInfo.set(n.recordId, n); else if (n.entryType === 'exclusion_revoked') exInfo.delete(n.recordId);
    const again = () => showSubject(code);
    const from = h('input', { type: 'date', class: 'custom-from', value: st.custom.from });
    const to = h('input', { type: 'date', class: 'custom-to', value: st.custom.to });

    const sessionRow = (s) => {
      const isEx = excluded.has(s.id);
      const reasonInput = h('input', { type: 'text', class: 'reason-input', maxlength: 500, placeholder: '제외하는 이유 (필수)', 'aria-label': '제외 사유' });
      const msg = h('span', { class: 'reason-msg', role: 'alert' }, '');
      return h('li', { class: `card session-row${isEx ? ' is-excluded' : ''}`, 'data-id': s.id },
        h('span', { class: 'session-text' }, `${timeOf(s.recordedAt).slice(11)} · ${nameOf(s.activityId)} ${s.mode === 'regular' ? '' : `[${MODE_LABEL_KO[s.mode]}] `}· ${STATUS_KO[s.status] ?? s.status} · 시행 ${s.completedTrials}개 · 참여도 ${participationText(s.participation)}`, isEx ? h('strong', { class: 'excluded-badge' }, ` · 리포트에서 제외됨 (${exInfo.get(s.id)?.counselorCode ?? '-'} · ${timeOf(exInfo.get(s.id)?.createdAt)} · ${exInfo.get(s.id)?.reason ?? ''})`) : null),
        h('span', { class: 'row-actions' },
          h('button', { type: 'button', class: 'open-record', onclick: () => detailScreens.showDetail(s.id, again) }, '상세'),
          isEx
            ? h('button', { type: 'button', class: 'unexclude', onclick: async () => { try { await data.revoke(code, s.id); again(); } catch (e) { msg.textContent = e.message; } } }, '제외 취소')
            : st.reasonFor === s.id
              ? h('span', { class: 'reason-form' }, reasonInput,
                h('button', { type: 'button', class: 'exclude-confirm', onclick: async () => { if (!reasonInput.value.trim()) { msg.textContent = '제외 사유를 적어 주세요.'; return; } try { st.reasonFor = null; await data.exclude(code, s.id, reasonInput.value.trim()); again(); } catch (e) { msg.textContent = e.message; } } }, '제외'),
                h('button', { type: 'button', class: 'exclude-cancel link', onclick: () => { st.reasonFor = null; again(); } }, '취소'), msg)
              : h('button', { type: 'button', class: 'exclude', onclick: () => { st.reasonFor = s.id; again(); } }, '리포트에서 제외')));
    };

    const noteBox = h('textarea', { class: 'note-input', rows: 3, maxlength: 5000, 'aria-label': '새 메모' });
    const noteMsg = h('span', { class: 'note-msg', role: 'alert' }, '');
    frame(
      h('button', { type: 'button', class: 'back link', onclick: showList }, '← 참가자 목록'),
      h('h2', {}, code),
      settingsPicker(st, settings, again),
      h('div', { class: 'periods' },
        ...PERIODS.map(([key, label]) => h('button', { type: 'button', class: `period period-${key}`, 'aria-pressed': String(st.period === key), onclick: () => { st.period = key; again(); } }, label)),
        h('button', { type: 'button', class: 'period period-custom', 'aria-pressed': String(st.period === 'custom'), onclick: () => { st.period = 'custom'; st.custom = { from: from.value, to: to.value }; again(); } }, '직접'),
        h('span', { class: 'custom-range' }, from, ' ~ ', to)),
      h('p', { class: 'note' }, `기간: ${range.from.slice(0, 10)} ~ ${range.to.slice(0, 10)} (한국 시간 기준 하루)`),
      h('div', { class: 'cards summary' },
        h('p', { class: 'summary-sessions' }, `기간 안 세션 ${sessions.length}개(완료 ${sessions.filter((s) => s.status === 'completed').length}개) · 기록이 있는 날 ${days.length}일`),
        log.excludedRecordIds.length ? h('p', { class: 'summary-excluded' }, `제외 표시한 세션 ${log.excludedRecordIds.length}개`) : null),
      h('div', { class: 'small-row no-print' },
        h('button', { type: 'button', class: 'open-report', onclick: () => showReport(code) }, '리포트 보기'),
        h('button', { type: 'button', class: 'export-scores', onclick: () => exportScores(code, st, bundle) }, '점수 CSV'),
        h('button', { type: 'button', class: 'export-raw', onclick: () => exportRaw(code, st, bundle, range) }, '원자료 CSV'),
        h('button', { type: 'button', class: 'print-page', onclick: () => print() }, '인쇄 / PDF로 저장')),
      days.length === 0 ? h('p', { class: 'empty' }, '이 기간에는 기록이 없어요.') : days.map((day) => h('section', { class: 'day' }, h('h3', {}, day),
        ...flows.filter((f) => f.day === day).map((f) => h('p', { class: 'flow-plan' }, `활동 순서: ${f.plan.map((p) => `${p.name ?? nameOf(p.activityId)}(${STATUS_KO[p.status] ?? p.status})`).join(' → ')}`)),
        h('ul', { class: 'list' }, sessions.filter((s) => s.day === day).map(sessionRow)))),
      h('section', { class: 'counselor-notes' },
        h('h3', {}, '메모'),
        log.notes.filter((n) => n.entryType === 'note').length === 0 ? h('p', { class: 'empty' }, '아직 메모가 없어요.')
          : h('ul', { class: 'list notes' }, log.notes.filter((n) => n.entryType === 'note').slice().reverse().map((n) => h('li', { class: 'card note-row' }, h('span', {}, h('strong', {}, timeOf(n.createdAt)), ' ', h('span', { class: 'wrap' }, n.text))))),
        h('div', { class: 'note-add no-print' }, noteBox,
          h('button', { type: 'button', class: 'note-save', onclick: async () => { if (!noteBox.value.trim()) { noteMsg.textContent = '메모 내용을 적어 주세요.'; return; } try { await data.addNote(code, noteBox.value.trim()); again(); } catch (e) { noteMsg.textContent = e.message; } } }, '메모 추가'), noteMsg),
        log.notes.some((n) => n.entryType !== 'note') ? h('details', { class: 'exclusion-log' }, h('summary', {}, '제외 표시 기록(연결된 상담가 모두에게 같아요)'),
          h('ul', { class: 'list' }, log.notes.filter((n) => n.entryType !== 'note').slice().reverse().map((n) => h('li', { class: 'card' }, `${timeOf(n.createdAt)} · ${n.counselorCode} · ${n.entryType === 'exclusion' ? '제외' : '제외 취소'} · ${n.recordId} ${n.reason ? `· ${n.reason}` : ''}`)))) : null));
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
