// Designer mode (설계자 모드) screens. Plain DOM like the counselor screens. The designer settings are read and written ONLY through the storage
// object passed in (src/storage/designerStore.js); scores shown by the preview are derived on the fly and never stored.
// Editing never re-draws a page: a cell change only updates that cell, the "unsaved" mark and the message box (so clicks are never lost).
import { h, mount } from '../ui/dom.js';
import {
  ACTIVITY_IDS, ACTIVITY_NAMES, ELEMENT_LIST, elementName,
} from './dictionary.js';
import { retagRecord, reasonText } from './retag.js';
import { THRESHOLD_KINDS } from './thresholds.js';
import {
  ACTIVITY_SCORE_FORMULA, CELL, CELL_LABEL, zeroLabel, MAP_KINDS, TABLE_LINKS, TABLE_SCORE, TABLE_THRESHOLDS, addRow, applyTable, cellState, createEmptySettings, getTable, isAllUnset, removeRow, tableIds, validateSettings,
} from './model.js';
import {
  allTablesCsv, cellToText, diffSettings, importTableCsv, parseSettingsJson, settingsToJson, tableToCsv, textToCell,
} from './io.js';
import { evaluateWithSettings } from './evaluate.js';
import { sampleSet } from './sample.js';

export const NAV = Object.freeze([
  ['score', '활동 점수 가중치'], ['values', '① → ② 계산값'], ['indicators', '② → 지표'], ['elements', '② → 요소'], ['links', '활동–요소 연결'],
  ['thresholds', '태그 기준값'], ['history', '버전 기록'], ['io', '내보내기·가져오기'], ['preview', '재채점 미리보기'],
]);
const STATE_CLASS = { [CELL.UNSET]: 'cell-unset', [CELL.ZERO]: 'cell-zero', [CELL.VALUE]: 'cell-value' };
const json = (v) => JSON.stringify(v);

/** Short text for one scoring result. */
export const resultText = (r) => {
  if (!r) return '-';
  if (r.status === 'ok') return String(Math.round(r.value * 1000) / 1000);
  return ({ unset: r.reason === 'no_relation' ? '관계 없음' : '가중치 미설정', insufficient: '자료 부족', invalid: '가중치 오류', undecided: '미정' })[r.status] ?? r.status;
};

export function createDesignerScreens({ frame, store, recordsStorage, download, readFile, now = () => new Date(), onActiveChanged = () => {}, goHome = () => {} }) {
  const view = { page: 'score', activity: ACTIVITY_IDS[0], tab: 'num' };
  let base = createEmptySettings(); // the ACTIVE version (what the app uses); the empty document when nothing was saved
  let draft = createEmptySettings(); // what is being edited
  let activeVersion = null;

  const dirty = () => json(draft) !== json(base);
  const unsavedMark = h('span', { class: 'unsaved', role: 'status' }, '');
  const activeLabel = h('strong', { class: 'active-label' }, '');
  const setActiveLabel = () => { activeLabel.textContent = `사용 중인 설정: ${activeVersion === null ? '없음(전부 미정)' : `버전 ${activeVersion}`}`; };
  const messages = h('div', { class: 'validation', role: 'status' });
  const refreshChrome = (tableIds_ = null) => {
    unsavedMark.textContent = dirty() ? '● 저장하지 않은 변경이 있어요' : '';
    setActiveLabel();
    const v = validateSettings(draft);
    const lines = (tableIds_ ? tableIds_.flatMap((id) => [...(v.byTable[id]?.errors ?? []).map((t) => ['error', t]), ...(v.byTable[id]?.warnings ?? []).map((t) => ['warn', t])])
      : [...v.errors.map((t) => ['error', t]), ...v.warnings.map((t) => ['warn', t])]);
    messages.replaceChildren(...(lines.length ? [h('ul', {}, lines.slice(0, 40).map(([k, t]) => h('li', { class: `msg-${k}` }, `${k === 'error' ? '⚠ 오류' : '△ 경고'}: ${t}`)))] : [h('p', { class: 'ok-msg' }, '검증 메시지가 없어요.')]));
  };

  async function load() {
    const active = await store.getActiveDesignerSettings();
    activeVersion = active?.settingsVersion ?? null;
    base = active ?? createEmptySettings();
    draft = JSON.parse(JSON.stringify(base));
  }

  // ---------------------------------------------------------------- shell
  function shell(content) {
    const nav = h('nav', { class: 'designer-nav', 'aria-label': '설계자 메뉴' }, NAV.map(([id, label]) => h('button', {
      type: 'button', class: `nav-${id}${view.page === id ? ' current' : ''}`, 'aria-current': view.page === id ? 'page' : null,
      onclick: () => go(id),
    }, label)));
    frame(
      h('div', { class: 'banner banner-designer' }, '설계자 모드'),
      h('div', { class: 'designer-top' },
        h('button', { type: 'button', class: 'designer-home link', onclick: () => { if (dirty() && !globalThis.confirm?.('저장하지 않은 변경이 있어요. 그래도 나갈까요?')) return; goHome(); } }, '← 나가기'),
        activeLabel, unsavedMark),
      h('div', { class: 'designer-layout' }, nav, h('section', { class: 'designer-page' }, content)));
  }
  const go = (page) => { view.page = page; show(); };

  async function show() {
    const pages = { score: pageScore, values: pageMaps('calcValueMaps'), indicators: pageMaps('indicatorMaps'), elements: pageMaps('elementMaps'), links: pageLinks, thresholds: pageThresholds, history: pageHistory, io: pageIo, preview: pagePreview };
    const content = await pages[view.page]();
    shell(content);
    refreshChrome(view.tables ?? null);
  }

  // ---------------------------------------------------------------- generic editable table
  function tableEditor(id, { filter = null } = {}) {
    const t = getTable(draft, id);
    if (filter) t.rows = t.rows.filter(filter);
    const inputs = new Map();
    const head = h('tr', {}, h('th', {}, t.rowLabel), t.attrName ? h('th', {}, t.attrName) : null, t.cols.map((c) => h('th', {}, ELEMENT_LIST.some((e) => e.id === c.id) ? elementName(c.id) : (c.label ?? c.id))), t.defaults ? h('th', {}, '기본값') : null, t.id === TABLE_THRESHOLDS ? h('th', {}, '기본값') : null);
    const body = t.rows.map((r) => h('tr', { 'data-row': r.id },
      h('th', { scope: 'row' }, t.id === TABLE_SCORE ? ACTIVITY_NAMES[r.id] : (t.id === TABLE_LINKS ? ACTIVITY_NAMES[r.id] : (r.label ?? r.id)),
        r.label && r.label !== r.id && t.id !== TABLE_THRESHOLDS ? h('small', {}, ` (${r.id})`) : null),
      t.attrName ? h('td', {}, t.attrOptions ? h('select', { class: 'row-attr', 'aria-label': `${r.id} ${t.attrName}`, onchange: (e) => { draft = applyTable(draft, id, { cells: { [r.id]: currentCells(id)[r.id] }, attrs: { [r.id]: e.target.value } }); refreshChrome([id]); } }, t.attrOptions.map((o) => h('option', { value: o, selected: o === r.attr }, o))) : r.attr) : null,
      t.cols.map((c) => {
        if (t.enabled && !t.enabled(r.id, c.id)) return h('td', { class: 'cell-na', title: '이 활동에는 없는 태그' }, '—');
        const v = t.cells[r.id]?.[c.id] ?? null;
        const input = h('input', { type: 'text', inputmode: 'decimal', class: `cell ${STATE_CLASS[cellState(v)]}`, value: cellToText(v), placeholder: '미정', 'aria-label': `${r.id} ${c.id}`, 'data-row': r.id, 'data-col': c.id, title: cellTitle(id, c.id, v) });
        const label = h('span', { class: 'cell-label' }, v === 0 ? zeroLabel(id, c.id) : '');
        input.addEventListener('change', () => { onCell(id, r.id, c.id, input); label.textContent = input.value.trim() !== '' && Number(input.value) === 0 ? zeroLabel(id, c.id) : ''; });
        inputs.set(`${r.id}\u0000${c.id}`, input);
        return h('td', {}, input, label);
      }),
      id === TABLE_THRESHOLDS ? h('td', { class: 'default-cell' }, r.def === null ? '(미정)' : `${r.def} ${r.attr}`) : null));
    return h('div', { class: 'table-wrap' }, h('table', { class: 'designer-table', 'data-table': id }, h('thead', {}, head), h('tbody', {}, body)));
  }
  const cellTitle = (id, col, v) => `${cellState(v) === CELL.ZERO ? zeroLabel(id, col) : CELL_LABEL[cellState(v)]} · 빈칸=미정, ${zeroLabel(id, col)}${id === TABLE_SCORE && col !== 'correct' ? ' · 오류 태그 칸은 가중치가 클수록 감점이 줄어요' : ''}`;
  const currentCells = (id) => getTable(draft, id).cells;

  function onCell(id, row, col, input) {
    let value;
    try { value = textToCell(input.value); } catch (e) { input.classList.add('cell-bad'); input.title = e.message; refreshChrome([id]); view.lastBad = `${row}/${col}`; return; }
    input.classList.remove('cell-bad');
    const cells = currentCells(id);
    cells[row] = { ...(cells[row] ?? {}), [col]: value };
    draft = applyTable(draft, id, { cells: { [row]: cells[row] } });
    input.className = `cell ${STATE_CLASS[cellState(value)]}`;
    input.title = cellTitle(id, col, value);
    refreshChrome(view.tables ?? [id]);
  }

  // ---------------------------------------------------------------- footer: save / revert
  function footer() {
    const note = h('input', { type: 'text', class: 'save-note', placeholder: '이번 저장의 한 줄 메모', 'aria-label': '저장 메모', maxlength: 200 });
    const status = h('span', { class: 'save-status', role: 'status' }, '');
    return h('div', { class: 'designer-footer' },
      messages,
      h('div', { class: 'save-row' }, note,
        h('button', { type: 'button', class: 'save', onclick: async () => {
          const v = validateSettings(draft);
          if (v.errors.length) { status.textContent = '오류가 있어서 저장할 수 없어요. 위 메시지를 확인하세요.'; return; }
          if (!note.value.trim()) { status.textContent = '한 줄 메모를 적어 주세요.'; note.focus(); return; }
          try {
            const saved = await store.saveDesignerSettings({ ...draft, note: note.value.trim() });
            base = saved; draft = JSON.parse(JSON.stringify(saved)); activeVersion = saved.settingsVersion;
            onActiveChanged(saved);
            note.value = '';
            status.textContent = `버전 ${saved.settingsVersion}으로 저장했어요. 지금부터 이 설정을 써요.`;
            refreshChrome(view.tables ?? null);
            unsavedMark.textContent = '';
          } catch (e) { status.textContent = `저장하지 못했어요: ${e.message}`; }
        } }, '저장'),
        h('button', { type: 'button', class: 'revert', onclick: () => { draft = JSON.parse(JSON.stringify(base)); show(); } }, '되돌리기'), status));
  }
  const withFooter = (...nodes) => h('div', {}, ...nodes, footer());
  const activityPicker = () => h('label', { class: 'picker' }, '활동 ', h('select', { class: 'activity-select', onchange: (e) => { view.activity = e.target.value; show(); } },
    ACTIVITY_IDS.map((a) => h('option', { value: a, selected: a === view.activity }, ACTIVITY_NAMES[a]))));
  const legend = (scoreTable = false) => h('p', { class: 'legend note' }, h('span', { class: 'chip cell-unset' }, '빈칸 = 미정'), ' ', h('span', { class: 'chip cell-zero' }, scoreTable ? '0 = 감점 최대 (오류 태그 칸)' : '0 = 관계 없음'), ' ', h('span', { class: 'chip cell-value' }, '숫자 = 값'), ' · 미정은 0이 아니에요. 미정이 남으면 그 부분은 계산하지 않고 "가중치 미설정"으로 보여요.');

  // ---------------------------------------------------------------- pages
  async function pageScore() {
    view.tables = [TABLE_SCORE];
    return withFooter(h('h2', {}, '활동 점수 가중치'), h('div', { class: 'formula' }, ACTIVITY_SCORE_FORMULA.map((l) => h('p', {}, l)), h('p', { class: 'note' }, '※ 오류 태그 칸에서는 가중치가 클수록 감점이 줄어요. 0 = 감점 최대(맞음 가중치만큼 깎임). 행마다 "맞음(공통)" 한 칸과 그 활동의 오류 태그 칸이 있어요. 겹침 규칙 [잠정]: 감점을 모두 더함.')), legend(true), tableEditor(TABLE_SCORE));
  }

  const pageMaps = (kind) => async () => {
    const parts = ['num', 'den'];
    view.tables = parts.map((p) => `${kind}/${view.activity}/${p}`);
    const titles = { calcValueMaps: '① 태그 → ② 계산값', indicatorMaps: '② 계산값 → 지표', elementMaps: '② 계산값 → 요소' };
    const adder = kind === 'elementMaps' ? null : h('form', { class: 'add-row', onsubmit: (e) => { e.preventDefault(); const f = e.target; try { draft = addRow(draft, kind, view.activity, f.elements.rowid.value.trim()); show(); } catch (err) { f.querySelector('.add-error').textContent = err.message; } } },
      h('input', { name: 'rowid', placeholder: kind === 'calcValueMaps' ? '새 계산값 이름(영문)' : '새 지표 이름(영문)', 'aria-label': '새 행 이름' }), h('button', { type: 'submit', class: 'add-row-btn' }, '행 추가'), h('span', { class: 'add-error error' }, ''));
    const remover = kind === 'elementMaps' ? null : h('div', { class: 'remove-rows' }, Object.keys(draft[kind][view.activity] ?? {}).map((rid) => h('button', { type: 'button', class: 'link remove-row', onclick: () => { draft = removeRow(draft, kind, view.activity, rid); show(); } }, `${rid} 지우기`)));
    const note = kind === 'elementMaps' ? '요소는 6개로 정해져 있어요. 열은 ① 표에서 만든 ② 계산값입니다. 먼저 "활동–요소 연결"에서 이 활동이 그 요소로 가는지 정하세요.'
      : (kind === 'indicatorMaps' ? '열은 ① 표에서 만든 ② 계산값입니다.' : '열은 이 활동의 태그와 trial_count(유효 시행 수)입니다. 분모를 쓰면 비율(분자·분모 가중치 각각 합 1), 안 쓰면 합계(가중치 그대로)예요.');
    return withFooter(h('h2', {}, titles[kind]), activityPicker(), h('p', { class: 'note' }, note), legend(), adder, remover,
      h('h3', {}, '분자'), tableEditor(view.tables[0]), h('h3', {}, '분모 (비우면 합계/개수 방식)'), tableEditor(view.tables[1]));
  };

  async function pageLinks() {
    view.tables = [TABLE_LINKS];
    return withFooter(h('h2', {}, '활동–요소 연결'), h('p', { class: 'note' }, '칸의 값 = 그 활동이 그 요소에 기여하는 가중치(기간 집계에서 쓸 값). 0 = 관계 없음, 빈칸 = 아직 정하지 않음(미정).'), legend(), tableEditor(TABLE_LINKS));
  }

  async function pageThresholds() {
    view.tables = [TABLE_THRESHOLDS];
    return withFooter(h('h2', {}, '태그 기준값'),
      h('p', { class: 'note' }, '지금 앱에 들어 있는 모든 기준값과 현재 기본값입니다. 칸을 비워 두면 기본값을 써요. "(미정)"인 기본값은 아직 정해지지 않은 기준입니다.'),
      h('section', { class: 'threshold-group group-judgment' }, h('h3', {}, `판정 기준 (재태깅됨)`),
        h('p', { class: 'note' }, '기록된 키 입력과 소리 시각을 어떤 태그로 볼지만 정하는 값이에요. 저장하면 이미 저장된 기록도 이 기준으로 태그를 다시 만들어서 점수가 모두 다시 계산돼요(기록 당시 태그는 감사용으로만 남아요). 이미 기록된 입력 범위 안에서만 다시 판정할 수 있어요.'),
        tableEditor(TABLE_THRESHOLDS, { filter: (r) => r.kind === 'judgment' })),
      h('section', { class: 'threshold-group group-progress' }, h('h3', {}, '진행 설정 (새 세션부터 적용)'),
        h('p', { class: 'note' }, '세션이 진행되는 동안 참가자가 겪는 것(반응 창이 열려 있는 시간, 답변 제한 시간 등)을 바꾸는 값이에요. 새로 시작하는 세션부터 적용돼요. 이미 저장된 기록은 그때 쓴 값 그대로예요(그 뒤의 입력은 기록되지 않았기 때문이에요).'),
        tableEditor(TABLE_THRESHOLDS, { filter: (r) => r.kind === 'progress' })));
  }

  async function pageHistory() {
    view.tables = [];
    const list = await store.listDesignerSettings();
    const a = h('select', { class: 'cmp-a', 'aria-label': '비교 A' }, list.map((x) => h('option', { value: x.settingsVersion }, `버전 ${x.settingsVersion}`)));
    const b = h('select', { class: 'cmp-b', 'aria-label': '비교 B' }, list.map((x, i) => h('option', { value: x.settingsVersion, selected: i === list.length - 1 }, `버전 ${x.settingsVersion}`)));
    const out = h('div', { class: 'cmp-out' });
    const status = h('p', { class: 'save-status', role: 'status' }, '');
    return h('div', {}, h('h2', {}, '버전 기록'), h('p', { class: 'note' }, '저장할 때마다 새 버전이 쌓여요(지워지지 않아요). 지금 쓰는 설정은 "사용 중"입니다.'),
      list.length === 0 ? h('p', { class: 'empty' }, '저장된 버전이 아직 없어요.') : h('table', { class: 'versions' },
        h('thead', {}, h('tr', {}, ['버전', '저장 시각', '메모', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, list.map((x) => h('tr', { 'data-version': x.settingsVersion }, h('td', {}, x.active ? `${x.settingsVersion} (사용 중)` : x.settingsVersion), h('td', {}, x.savedAt), h('td', { class: 'wrap' }, x.note),
          h('td', {}, x.active ? null : h('button', { type: 'button', class: 'activate', onclick: async () => {
            if (dirty() && !globalThis.confirm?.('저장하지 않은 변경은 사라져요. 이 버전을 사용할까요?')) return;
            const doc = await store.activateDesignerSettings(x.settingsVersion); base = doc; draft = JSON.parse(JSON.stringify(doc)); activeVersion = doc.settingsVersion; onActiveChanged(doc); show();
          } }, '이 버전 사용')))))),
      list.length >= 2 ? h('div', { class: 'compare' }, h('h3', {}, '두 버전 비교'), a, ' ↔ ', b, h('button', { type: 'button', class: 'compare-btn', onclick: async () => {
        const [x, y] = await Promise.all([store.getDesignerSettings(Number(a.value)), store.getDesignerSettings(Number(b.value))]);
        out.replaceChildren(diffView(diffSettings(x, y), `버전 ${a.value} → 버전 ${b.value}`));
      } }, '비교'), out) : null, status);
  }

  const diffView = (diff, title) => h('div', { class: 'diff' }, h('p', {}, `${title}: 바뀐 칸 ${diff.length}개`),
    diff.length ? h('table', { class: 'diff-table' }, h('thead', {}, h('tr', {}, ['표', '행', '열', '이전', '이후'].map((t) => h('th', {}, t)))),
      h('tbody', {}, diff.slice(0, 200).map((d) => h('tr', {}, h('td', {}, d.table), h('td', {}, d.row), h('td', {}, d.col), h('td', {}, d.before === null ? '미정' : String(d.before)), h('td', {}, d.after === null ? '미정' : String(d.after)))))) : null,
    diff.length > 200 ? h('p', { class: 'note' }, '처음 200칸만 보여요.') : null);

  async function pageIo() {
    view.tables = [];
    const status = h('p', { class: 'io-status', role: 'status' }, '');
    const preview = h('div', { class: 'import-preview' });
    const tableSel = h('select', { class: 'csv-table', 'aria-label': '내보낼 표' }, tableIds(draft).filter((id) => { const t = getTable(draft, id); return t.rows.length && t.cols.length; }).map((id) => h('option', { value: id }, id)));
    const stage = (settings, warnings, label) => {
      const diff = diffSettings(draft, settings);
      const v = validateSettings(settings);
      preview.replaceChildren(h('h3', {}, `가져오기 미리보기: ${label}`), diffView(diff, '현재 편집 중인 설정과 비교'),
        ...(warnings.length ? [h('ul', {}, warnings.map((w) => h('li', { class: 'msg-warn' }, `△ ${w}`)))] : []), ...(v.warnings.length ? [h('p', { class: 'note' }, `검증 경고 ${v.warnings.length}개 (적용한 뒤 각 표에서 확인하세요)`)] : []),
        h('button', { type: 'button', class: 'apply-import', onclick: () => { draft = settings; preview.replaceChildren(); status.textContent = '편집 중인 설정에 적용했어요. 저장해야 쓰기 시작해요.'; refreshChrome(); } }, '적용(아직 저장은 아니에요)'),
        h('button', { type: 'button', class: 'cancel-import link', onclick: () => preview.replaceChildren() }, '취소'));
    };
    const fileInput = h('input', { type: 'file', class: 'import-file', accept: '.json,.csv,application/json,text/csv', 'aria-label': '가져올 파일' });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0]; if (!file) return;
      try {
        const text = await (readFile ? readFile(file) : file.text());
        if (/\.csv$/i.test(file.name)) {
          const r = importTableCsv(draft, text); stage(r.settings, r.warnings, `${file.name} (${r.tableId})`);
        } else {
          const r = parseSettingsJson(text);
          if (!r.settings) { preview.replaceChildren(h('ul', {}, r.errors.map((e) => h('li', { class: 'msg-error' }, `⚠ ${e}`)))); return; }
          stage(r.settings, [], file.name);
        }
        status.textContent = '';
      } catch (e) { preview.replaceChildren(h('p', { class: 'msg-error' }, `⚠ 가져올 수 없어요: ${e.message}`)); }
    });
    return h('div', {}, h('h2', {}, '내보내기·가져오기'),
      h('h3', {}, '내보내기'), h('p', { class: 'note' }, '편집 중인 설정을 내보내요(저장 여부와 상관없이). CSV는 엑셀에서 고칠 수 있어요: 빈칸=미정, 0=관계 없음.'),
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'export-json', onclick: () => download(settingsToJson(draft), `audhat-designer-settings-v${draft.settingsVersion}.json`) }, 'JSON (전체)'),
        h('button', { type: 'button', class: 'export-csv-all', onclick: () => { for (const f of allTablesCsv(draft)) download(f.text, f.filename); } }, 'CSV (모든 표)'),
        tableSel, h('button', { type: 'button', class: 'export-csv-one', onclick: () => download(tableToCsv(getTable(draft, tableSel.value)), `designer-${tableSel.value.replaceAll('/', '_')}.csv`) }, '이 표만 CSV')),
      h('h3', {}, '가져오기'), h('p', { class: 'note' }, 'JSON(전체 문서) 또는 CSV(표 하나)를 고르면 바뀌는 칸을 먼저 보여 줘요. 적용해도 저장하기 전에는 앱에 영향이 없어요.'), fileInput, preview, status);
  }

  async function pagePreview() {
    view.tables = [];
    const out = h('div', { class: 'preview-out' });
    const source = h('select', { class: 'preview-source', 'aria-label': '자료' }, h('option', { value: 'sample' }, '내장 예시 자료 (가짜 시행)'), h('option', { value: 'records' }, '저장된 기록 (이 브라우저)'));
    const compute = async () => {
      const rows = []; const unitSections = [];
      if (source.value === 'sample') {
        for (const [act, units] of Object.entries(sampleSet())) rows.push({ act, n: units.length, unitsDraft: units, unitsActive: units });
      } else {
        const recs = recordsStorage ? await recordsStorage.getRecords({ kind: 'session' }) : [];
        const groups = {};
        for (const r of recs) { if (!Array.isArray(r.data?.units)) continue; (groups[r.activityId] ??= []).push(r); }
        for (const [act, list] of Object.entries(groups)) {
          const cuts = list.map((r) => ({ r, draft: retagRecord(r, draft), active: retagRecord(r, base) }));
          rows.push({ act, n: list.length, unitsDraft: cuts.flatMap((c) => c.draft.units), unitsActive: cuts.flatMap((c) => c.active.units), cuts });
          for (const c of cuts.slice(0, 20)) unitSections.push({ act, ...c });
        }
      }
      const results = rows.map((r) => {
        let d; let a; let err = null;
        try { d = evaluateWithSettings(draft, r.act, r.unitsDraft); a = evaluateWithSettings(base, r.act, r.unitsActive); } catch (e) { err = e.message; }
        return { ...r, d, a, err };
      });
      out.replaceChildren(h('p', { class: 'note' }, `초안(편집 중) ↔ 사용 중(${activeVersion === null ? '없음' : `버전 ${activeVersion}`}). 저장된 기록은 원자료에서 태그를 다시 만들어 계산해요. 아무것도 저장하지 않아요.${results.length === 0 ? ' 자료가 없어요.' : ''}`),
        ...results.map((r) => h('div', { class: 'preview-activity', 'data-activity': r.act }, h('h3', {}, `${ACTIVITY_NAMES[r.act]} (${source.value === 'sample' ? '시행' : '기록'} ${r.n}${source.value === 'sample' ? '개' : '개'})`),
          r.err ? h('p', { class: 'msg-error' }, `계산할 수 없어요: ${r.err}`) : previewTable(r))),
        ...(unitSections.length ? [h('h3', {}, '단위별 태그: 기록 당시 / 사용 중 기준값 / 초안 기준값')] : []),
        ...unitSections.map((u) => unitTable(u)));
    };
    const tagsText = (t) => t.join('+');
    const unitTable = ({ act, r, draft: d, active: a }) => h('div', { class: 'unit-preview', 'data-record': r.id ?? '' },
      h('h4', {}, `${ACTIVITY_NAMES[act]} · ${r.recordedAt ?? ''} · ${r.mode ?? ''}`),
      !d.canRetag ? h('p', { class: 'note retag-note' }, `${reasonText(d.reason)} → 기록 당시 태그 그대로 (다시 태깅할 수 없어요)`) : null,
      h('table', { class: 'preview-table unit-diff' }, h('thead', {}, h('tr', {}, ['단위', '기록 당시', '사용 중 기준값', '초안 기준값'].map((t) => h('th', {}, t)))),
        h('tbody', {}, d.audit.slice(0, 60).map((x, i) => { const act0 = a.audit[i]; const changed = tagsText(x.tags) !== tagsText(x.tagsAtRecording) || tagsText(x.tags) !== tagsText(act0?.tags ?? x.tags);
          return h('tr', { class: changed ? 'changed' : '' }, h('td', {}, x.id), h('td', {}, tagsText(x.tagsAtRecording)), h('td', {}, tagsText(act0?.tags ?? x.tagsAtRecording)), h('td', {}, tagsText(x.tags))); }))),
      d.audit.length > 60 ? h('p', { class: 'note' }, `처음 60개 단위만 보여요 (전체 ${d.audit.length}개).`) : null);
    const previewTable = ({ d, a }) => {
      const lines = [['활동 점수', resultText(d.activityScore), resultText(a.activityScore)]];
      for (const [k, v] of Object.entries(d.values)) if (k !== 'trial_count') lines.push([`② ${k}`, resultText(v), resultText(a.values[k])]);
      for (const [k, v] of Object.entries(d.indicators)) lines.push([`지표 ${k}`, resultText(v), resultText(a.indicators[k])]);
      for (const e of ELEMENT_LIST) lines.push([`요소 ${e.name}`, resultText(d.elements[e.id]), resultText(a.elements[e.id])]);
      return h('table', { class: 'preview-table' }, h('thead', {}, h('tr', {}, ['항목', '초안', '사용 중'].map((t) => h('th', {}, t)))),
        h('tbody', {}, lines.map(([n, x, y]) => h('tr', { class: x !== y ? 'changed' : '' }, h('td', {}, n), h('td', {}, x), h('td', {}, y)))));
    };
    return h('div', {}, h('h2', {}, '재채점 미리보기'), h('p', { class: 'note' }, '점수는 저장된 원자료에서 태그를 다시 만들고 그때그때 계산한 값이에요. 저장하기 전에 효과를 볼 수 있어요.'), h('label', {}, '자료 ', source), h('button', { type: 'button', class: 'preview-run', onclick: compute }, '계산'), out);
  }

  return {
    NAV,
    state: view,
    async showHome(page = 'score') { await load(); view.page = page; await show(); },
    get draft() { return draft; },
    isEmpty: () => isAllUnset(draft),
  };
}

export { MAP_KINDS };
