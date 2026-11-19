// Designer settings document and its tables. PURE: no DOM, no storage, no clock.
//
// THE 3-STATE RULE (every weight cell):   null = UNSET ("미정")   0 = ZERO ("관계 없음")   a number > 0 = VALUE.
// UNSET is never 0: scoring treats UNSET as "not scorable" (가중치 미설정), ZERO as "no relation".
//
// Document: { schemaVersion, settingsVersion, savedAt, note,
//   activityScoreWeights: { act: { correct: cell, errors: { TAG: cell } } },
//   calcValueMaps:   { act: { valueId: { type, num: { col: cell }, den: { col: cell } } } },      ① tags -> ② calculated values   (cols: tags + trial_count)
//   indicatorMaps:   { act: { indicatorId: { label, direction, num: { valueId: cell }, den: {..} } } },   ② -> indicator
//   elementMaps:     { act: { elementId: { num: { valueId: cell }, den: {..} } } },                       ② -> element
//   activityElementLinks: { act: { elementId: cell } },
//   tagThresholds:   { act: { path: number | null } } }
// A missing key is UNSET.
import { ACTIVITY_IDS, CORRECT_ROW, DIRECTIONS, ELEMENT_IDS, SCHEMA_VERSION, TAG_DICTIONARY, TRIAL_COUNT_COLUMN, VALUE_TYPES, scoreRows, tagsOf } from './dictionary.js';
import { THRESHOLD_CATALOG, thresholdKey } from './thresholds.js';

export const CELL = Object.freeze({ UNSET: 'unset', ZERO: 'zero', VALUE: 'value' });
export const CELL_LABEL = Object.freeze({ unset: '미정', zero: '관계 없음', value: '값' });
/** What a stored 0 means in this table: in the score table an error tag's 0 is the biggest deduction; elsewhere 0 = no relation. */
export const zeroLabel = (tableId, colId) => (tableId === 'activityScoreWeights' ? (colId === 'correct' ? '0 (점수 계산 불가)' : '0 (감점 최대)') : '0 (관계 없음)');
export const isCellValue = (v) => v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
export const cellState = (v) => (v === null || v === undefined ? CELL.UNSET : (v === 0 ? CELL.ZERO : CELL.VALUE));

export const MAP_KINDS = Object.freeze(['calcValueMaps', 'indicatorMaps', 'elementMaps']);
const clone = (v) => JSON.parse(JSON.stringify(v));
const sumOf = (cells) => Object.values(cells ?? {}).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);

export function createEmptySettings() {
  return {
    schemaVersion: SCHEMA_VERSION, settingsVersion: 0, savedAt: null, note: '',
    activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {},
  };
}

/** True when nothing is set anywhere (the app then behaves exactly as without designer mode). */
export function isAllUnset(settings) {
  if (!settings) return true;
  const cellsSet = (cells) => Object.values(cells ?? {}).some((v) => typeof v === 'number');
  for (const row of Object.values(settings.activityScoreWeights ?? {})) if (typeof row?.correct === 'number' || cellsSet(row?.errors)) return false;
  for (const kind of MAP_KINDS) for (const rows of Object.values(settings[kind] ?? {})) for (const row of Object.values(rows)) if (cellsSet(row.num) || cellsSet(row.den)) return false;
  for (const links of Object.values(settings.activityElementLinks ?? {})) if (cellsSet(links)) return false;
  for (const o of Object.values(settings.tagThresholds ?? {})) if (cellsSet(o)) return false;
  return true;
}

// ---------------------------------------------------------------- tables (the editable matrices)
// A table = { id, title, rowLabel, rows: [{ id, attr?, attrs? }], cols: [{ id, label?, disabled? }], cells: { rowId: { colId: number|null } }, attrName?, attrOptions? }
export const TABLE_SCORE = 'activityScoreWeights';
export const TABLE_LINKS = 'activityElementLinks';
export const TABLE_THRESHOLDS = 'tagThresholds';

const ALL_SCORE_COLS = (() => { const s = new Set([CORRECT_ROW]); for (const a of ACTIVITY_IDS) for (const t of scoreRows(a)) s.add(t); return [...s]; })();

export function tableIds(settings) {
  const ids = [TABLE_SCORE, TABLE_LINKS, TABLE_THRESHOLDS];
  for (const kind of MAP_KINDS) for (const a of ACTIVITY_IDS) for (const part of ['num', 'den']) ids.push(`${kind}/${a}/${part}`);
  void settings;
  return ids;
}

const valueIdsOf = (settings, act) => Object.keys(settings.calcValueMaps?.[act] ?? {});

export function getTable(settings, id) {
  if (id === TABLE_SCORE) {
    const cells = {};
    for (const a of ACTIVITY_IDS) {
      const w = settings.activityScoreWeights?.[a] ?? {};
      cells[a] = { [CORRECT_ROW]: w.correct ?? null, ...Object.fromEntries(scoreRows(a).filter((t) => t !== CORRECT_ROW).map((t) => [t, w.errors?.[t] ?? null])) };
    }
    return {
      id, title: '활동 점수 가중치 (태그별)', rowLabel: '활동', rows: ACTIVITY_IDS.map((a) => ({ id: a })), cols: ALL_SCORE_COLS.map((c) => ({ id: c, label: c === CORRECT_ROW ? '맞음(공통)' : c })),
      cells, enabled: (r, c) => scoreRows(r).includes(c),
    };
  }
  if (id === TABLE_LINKS) {
    return {
      id, title: '활동–요소 연결 (요소로 가는 활동의 가중치)', rowLabel: '활동', rows: ACTIVITY_IDS.map((a) => ({ id: a })), cols: ELEMENT_IDS.map((e) => ({ id: e })),
      cells: Object.fromEntries(ACTIVITY_IDS.map((a) => [a, Object.fromEntries(ELEMENT_IDS.map((e) => [e, settings.activityElementLinks?.[a]?.[e] ?? null]))])), enabled: () => true,
    };
  }
  if (id === TABLE_THRESHOLDS) {
    const rows = THRESHOLD_CATALOG.map((t) => ({ id: thresholdKey(t), attr: t.unit, def: t.default, kind: t.kind, label: `${t.activityId} · ${t.label}` }));
    return { id, title: '태그 기준값 (비우면 기본값 사용)', rowLabel: '기준값', attrName: '단위', rows, cols: [{ id: 'value', label: '재정의' }], cells: Object.fromEntries(THRESHOLD_CATALOG.map((t) => [thresholdKey(t), { value: settings.tagThresholds?.[t.activityId]?.[t.path] ?? null }])), enabled: () => true, noZeroState: true };
  }
  const [kind, act, part] = id.split('/');
  if (!MAP_KINDS.includes(kind) || !ACTIVITY_IDS.includes(act) || !['num', 'den'].includes(part)) throw new RangeError(`unknown table "${id}"`);
  const rowsObj = settings[kind]?.[act] ?? {};
  let cols;
  let rowAttr = {};
  if (kind === 'calcValueMaps') { cols = [...tagsOf(act), TRIAL_COUNT_COLUMN].map((c) => ({ id: c })); rowAttr = { name: '종류', options: VALUE_TYPES, get: (r) => r.type ?? 'count' }; }
  else { cols = valueIdsOf(settings, act).map((c) => ({ id: c })); if (kind === 'indicatorMaps') rowAttr = { name: '방향', options: DIRECTIONS, get: (r) => r.direction ?? 'higher' }; }
  const rows = kind === 'elementMaps' ? ELEMENT_IDS.map((e) => ({ id: e })) : Object.keys(rowsObj).map((rid) => ({ id: rid, label: rowsObj[rid].label }));
  if (rowAttr.name) for (const r of rows) r.attr = rowAttr.get(rowsObj[r.id] ?? {});
  const cells = Object.fromEntries(rows.map((r) => [r.id, Object.fromEntries(cols.map((c) => [c.id, rowsObj[r.id]?.[part]?.[c.id] ?? null]))]));
  return { id, title: `${kind} · ${act} · ${part === 'num' ? '분자' : '분모'}`, rowLabel: kind === 'calcValueMaps' ? '② 계산값' : (kind === 'indicatorMaps' ? '지표' : '요소'), attrName: rowAttr.name, attrOptions: rowAttr.options, rows, cols, cells, enabled: () => true, editableRows: kind !== 'elementMaps' };
}

/** A new settings document with the table's cells (and row attributes) replaced. Cells of rows / columns that do not exist are ignored. */
export function applyTable(settings, id, { cells, attrs = {} }) {
  const next = clone(settings);
  const check = (v, where) => { if (!isCellValue(v)) throw new TypeError(`${where}: a weight must be blank, 0 or a number >= 0 (got ${v})`); };
  if (id === TABLE_SCORE) {
    for (const a of ACTIVITY_IDS) {
      const row = cells[a]; if (!row) continue;
      const out = { correct: null, errors: {} };
      for (const [c, v] of Object.entries(row)) {
        check(v, `${a}.${c}`);
        if (!scoreRows(a).includes(c) || v === null || v === undefined) continue;
        if (c === CORRECT_ROW) out.correct = v; else out.errors[c] = v;
      }
      if (out.correct === null && Object.keys(out.errors).length === 0) delete next.activityScoreWeights[a]; else next.activityScoreWeights[a] = out;
    }
    return next;
  }
  if (id === TABLE_LINKS) {
    for (const a of ACTIVITY_IDS) {
      const out = {};
      for (const [e, v] of Object.entries(cells[a] ?? {})) { check(v, `${a}.${e}`); if (ELEMENT_IDS.includes(e) && typeof v === 'number') out[e] = v; }
      if (Object.keys(out).length) next.activityElementLinks[a] = out; else delete next.activityElementLinks[a];
    }
    return next;
  }
  if (id === TABLE_THRESHOLDS) {
    next.tagThresholds = {};
    for (const t of THRESHOLD_CATALOG) {
      const v = cells[thresholdKey(t)]?.value;
      if (v === null || v === undefined) continue;
      check(v, thresholdKey(t));
      (next.tagThresholds[t.activityId] ??= {})[t.path] = v;
    }
    return next;
  }
  const [kind, act, part] = id.split('/');
  getTable(settings, id); // throws for an unknown table
  next[kind][act] ??= {};
  const rows = next[kind][act];
  for (const [rid, row] of Object.entries(cells)) {
    if (kind !== 'elementMaps' && !rows[rid]) rows[rid] = kind === 'calcValueMaps' ? { type: 'count', num: {}, den: {} } : { label: rid, direction: 'higher', num: {}, den: {} };
    if (kind === 'elementMaps' && !ELEMENT_IDS.includes(rid)) continue;
    rows[rid] ??= { num: {}, den: {} };
    const out = {};
    for (const [c, v] of Object.entries(row)) { check(v, `${rid}.${c}`); if (typeof v === 'number') out[c] = v; }
    rows[rid][part] = out;
    if (attrs[rid] !== undefined) { if (kind === 'calcValueMaps') rows[rid].type = attrs[rid]; if (kind === 'indicatorMaps') rows[rid].direction = attrs[rid]; }
  }
  for (const k of Object.keys(rows)) if (kind === 'elementMaps' && !Object.keys(rows[k].num ?? {}).length && !Object.keys(rows[k].den ?? {}).length) delete rows[k];
  if (Object.keys(rows).length === 0) delete next[kind][act];
  return next;
}

/** Add an empty row (a new ② calculated value / indicator). Returns the new document. */
export function addRow(settings, kind, act, rowId, extra = {}) {
  if (!['calcValueMaps', 'indicatorMaps'].includes(kind)) throw new RangeError('rows can only be added to calcValueMaps and indicatorMaps');
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(rowId)) throw new TypeError('row id: 1-40 letters, digits, _ . -');
  if (rowId === TRIAL_COUNT_COLUMN) throw new TypeError(`"${TRIAL_COUNT_COLUMN}" is built in`);
  const next = clone(settings);
  next[kind][act] ??= {};
  if (next[kind][act][rowId]) throw new TypeError(`row "${rowId}" already exists`);
  next[kind][act][rowId] = kind === 'calcValueMaps' ? { type: extra.type ?? 'count', num: {}, den: {} } : { label: extra.label ?? rowId, direction: extra.direction ?? 'higher', num: {}, den: {} };
  return next;
}

export function removeRow(settings, kind, act, rowId) {
  const next = clone(settings);
  if (next[kind]?.[act]) { delete next[kind][act][rowId]; if (Object.keys(next[kind][act]).length === 0) delete next[kind][act]; }
  return next;
}

// ---------------------------------------------------------------- validation
/** { errors: [...], warnings: [...], byTable: { tableId: { errors, warnings } } }. Errors are malformed values (block saving); warnings are rule violations / unfinished cells. */
export function validateSettings(settings) {
  const errors = []; const warnings = []; const byTable = {};
  const put = (tableId, level, text) => { (byTable[tableId] ??= { errors: [], warnings: [] })[level === 'e' ? 'errors' : 'warnings'].push(text); (level === 'e' ? errors : warnings).push(`[${tableId}] ${text}`); };
  if (!settings || typeof settings !== 'object') return { errors: ['설정 문서가 객체가 아니에요'], warnings, byTable };
  if (settings.schemaVersion !== SCHEMA_VERSION) put('document', 'e', `schemaVersion ${settings.schemaVersion} (이 앱은 ${SCHEMA_VERSION}만 읽어요)`);
  const checkCells = (tableId, where, cells) => { for (const [c, v] of Object.entries(cells ?? {})) if (!isCellValue(v)) put(tableId, 'e', `${where}.${c}: 숫자(0 이상) 또는 빈칸이어야 해요`); };
  for (const [a, w] of Object.entries(settings.activityScoreWeights ?? {})) {
    if (!TAG_DICTIONARY[a]) { put(TABLE_SCORE, 'e', `알 수 없는 활동 ${a}`); continue; }
    if (!isCellValue(w.correct)) put(TABLE_SCORE, 'e', `${a}.correct: 숫자(0 이상) 또는 빈칸`);
    checkCells(TABLE_SCORE, a, w.errors);
    for (const t of Object.keys(w.errors ?? {})) if (!TAG_DICTIONARY[a].errors.includes(t)) put(TABLE_SCORE, 'e', `${a}: ${t}는 이 활동의 오류 태그가 아니에요`);
    const c = w.correct;
    if (typeof c === 'number' && c === 0) put(TABLE_SCORE, 'w', `${a}: 맞음 가중치가 0이면 점수를 계산할 수 없어요`);
    for (const [t, v] of Object.entries(w.errors ?? {})) if (typeof v === 'number' && typeof c === 'number' && v > c) put(TABLE_SCORE, 'w', `${a}: ${t} (${v})가 맞음(${c})보다 커서 "가중치 오류"가 돼요`);
    const missing = scoreRows(a).filter((t) => (t === CORRECT_ROW ? w.correct : w.errors?.[t]) === undefined || (t === CORRECT_ROW ? w.correct : w.errors?.[t]) === null);
    if (missing.length) put(TABLE_SCORE, 'w', `${a}: 미정 ${missing.length}칸 (${missing.join(', ')}) — 미정인 태그가 나오면 점수를 계산하지 않아요`);
  }
  for (const kind of MAP_KINDS) {
    for (const [a, rows] of Object.entries(settings[kind] ?? {})) {
      if (!ACTIVITY_IDS.includes(a)) { put(`${kind}/${a}`, 'e', `알 수 없는 활동 ${a}`); continue; }
      for (const [rid, row] of Object.entries(rows)) {
        const tid = `${kind}/${a}/num`;
        checkCells(tid, `${rid}.num`, row.num); checkCells(`${kind}/${a}/den`, `${rid}.den`, row.den);
        if (kind === 'calcValueMaps' && !VALUE_TYPES.includes(row.type ?? 'count')) put(tid, 'e', `${rid}: 종류 ${row.type}`);
        if (kind === 'indicatorMaps' && !DIRECTIONS.includes(row.direction ?? 'higher')) put(tid, 'e', `${rid}: 방향 ${row.direction}`);
        const denAny = Object.values(row.den ?? {}).some((v) => typeof v === 'number');
        const denActive = Object.values(row.den ?? {}).some((v) => typeof v === 'number' && v > 0);
        if (denActive) { // ratio / weighted-mean mode: both sides are normalized to sum 1 (combine.js), so entered weights should add up to 1
          const sn = sumOf(row.num); const sd = sumOf(row.den);
          if (Math.abs(sn - 1) > 1e-6) put(tid, 'w', `${rid}: 분수(비율) 방식인데 분자 가중치 합이 ${round(sn)}예요 (1이어야 해요)`);
          if (Math.abs(sd - 1) > 1e-6) put(`${kind}/${a}/den`, 'w', `${rid}: 분모 가중치 합이 ${round(sd)}예요 (1이어야 해요)`);
        }
        const cols = kind === 'calcValueMaps' ? [...tagsOf(a), TRIAL_COUNT_COLUMN] : valueIdsOf(settings, a);
        const unsetNum = cols.filter((c) => !(typeof row.num?.[c] === 'number'));
        const unsetDen = denAny ? cols.filter((c) => !(typeof row.den?.[c] === 'number')) : [];
        if (cols.length && unsetNum.length) put(tid, 'w', `${rid}: 분자 미정 ${unsetNum.length}칸 — 미정이 남은 행은 계산하지 않아요(관계 없으면 0)`);
        if (unsetDen.length) put(`${kind}/${a}/den`, 'w', `${rid}: 분모를 쓰려면 모든 칸을 채우세요(미정 ${unsetDen.length}칸, 관계 없으면 0)`);
        if (kind !== 'calcValueMaps') for (const ref of [...Object.keys(row.num ?? {}), ...Object.keys(row.den ?? {})]) if (!(ref in (settings.calcValueMaps?.[a] ?? {}))) put(tid, 'w', `${rid}: 계산값 ${ref}가 ① 표에 없어요`);
      }
    }
  }
  for (const [a, links] of Object.entries(settings.activityElementLinks ?? {})) checkCells(TABLE_LINKS, a, links);
  for (const [a, o] of Object.entries(settings.tagThresholds ?? {})) for (const [p, v] of Object.entries(o)) if (v !== null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) put(TABLE_THRESHOLDS, 'e', `${a}/${p}: 숫자(0 이상) 또는 빈칸`);
  return { errors, warnings, byTable };
}
const round = (n) => Math.round(n * 1e6) / 1e6;

/** Plain-Korean formula text for the activity score (shown on the weights screen). */
export const ACTIVITY_SCORE_FORMULA = [
  '활동 점수 = 100 × (최대 − 총 감점) ÷ 최대, 0~100으로 자릅니다.',
  '최대 = (유효 시행 수) × (맞음 가중치).   감점 = 각 시행의 각 오류 태그마다 (맞음 가중치 − 그 태그 가중치)를 모두 더한 값.',
  '한 시행에 오류 태그가 여러 개이면 감점을 모두 더합니다 [잠정]. 보조 태그(MUL, ADI, INP, CRY)는 점수에 영향이 없어요.',
  '미정(빈칸)인 태그가 시행에 나오면 점수를 계산하지 않고 "가중치 미설정"으로 보여요. 오류 태그 칸에서는 가중치가 클수록 감점이 줄고, 0이면 감점이 가장 커요(맞음 가중치만큼).',
];
export { DIRECTIONS, VALUE_TYPES };
