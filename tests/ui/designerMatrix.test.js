// @vitest-environment jsdom
// 설계자 모드 ①→②·②→요소: 연결 행렬(토글), 가중치 줄, 결과 줄. 저장 방식(새 버전, 사용 지정 따로)은 그대로.
import { afterEach, describe, expect, it } from 'vitest';
import { createDesignerScreens } from '../../src/designer/screens.js';
import { addRow, applyTable, createEmptySettings } from '../../src/designer/model.js';
import { tagsOf } from '../../src/designer/dictionary.js';
import { WEIGHT_RULE_TEXT, disconnectUnset } from '../../src/designer/matrix.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { h, mount } from '../../src/ui/dom.js';

const ACT = 'cheongbaek_flags'; const [T1, T2] = tagsOf(ACT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out: ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const tog = (row, col, part = 'num') => q(`.mx-toggle[data-row="${row}"][data-col="${col}"][data-part="${part}"]`);
const click = async (el, init = {}) => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init })); await sleep(0); };
const typeIn = async (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); await sleep(0); };

let root; let screens; let calls;
afterEach(() => { root?.remove(); root = null; });
async function open(doc, page = 'values') {
  const base = createMemoryDesignerStore({ now: () => new Date('2026-12-09T00:00:00.000Z') });
  calls = [];
  const store = new Proxy(base, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push(k); return t[k](...a); } : t[k]) });
  if (doc) await base.saveDesignerSettings({ ...doc, note: '시작' }, { activate: true });
  root = document.createElement('div'); document.body.append(root);
  screens = createDesignerScreens({ frame: (...c) => mount(root, h('main', { class: 'wrap' }, ...c)), store, recordsStorage: createMemoryStorage(), download: () => {}, readFile: async () => '', now: () => new Date('2026-12-09T00:00:00.000Z') });
  q('.activity-select'); await screens.showHome(page);
  const sel = q('.activity-select'); sel.value = ACT; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(5);
  return store;
}
const baseDoc = () => addRow(createEmptySettings(), 'calcValueMaps', ACT, 'hit');

describe('①→② matrix', () => {
  it('derives toggles from the cells, writes back to the cells and the folded tables follow; weight lines only for connected cells', async () => {
    await open(baseDoc());
    expect(q('.activity-select')).toBeTruthy(); expect(q('.picker')).toBeTruthy(); // the activity picker comes first, as before
    expect(tog('hit', T1).dataset.state).toBe('unset'); expect(tog('hit', T1).textContent).toBe('◌');
    expect(q('.wline-empty')).toBeTruthy(); expect(qa('.wline')).toHaveLength(0);
    await click(tog('hit', T1)); // 미정 -> ●
    expect(tog('hit', T1).dataset.state).toBe('on'); expect(q(`table[data-table="calcValueMaps/${ACT}/num"] input.cell[data-row="hit"][data-col="${T1}"]`).value).toBe('1'); // the old table shows the same cell
    expect(qa('.wline')).toHaveLength(1);
    await click(tog('hit', T1)); expect(tog('hit', T1).dataset.state).toBe('off'); expect(tog('hit', T1).textContent).toBe('○');
    expect(qa('.wline')).toHaveLength(0); // ○ is not connected: no weight line
    await click(tog('hit', T1)); await click(tog('hit', T1), { shiftKey: true }); expect(tog('hit', T1).dataset.state).toBe('unset'); // Shift+click = 미정
    expect(screens.draft.calcValueMaps[ACT].hit.num).toEqual({});
  });
  it('the weight-lines text, numerator and denominator on separate lines, and a single connection without an input', async () => {
    await open(baseDoc());
    expect(q('.weight-rule').textContent).toContain(WEIGHT_RULE_TEXT); expect(WEIGHT_RULE_TEXT).toBe('분모가 있으면 분자와 분모의 가중치는 각각 합 1로 환산돼요.');
    await click(tog('hit', T1));
    expect(q('.wline-pass').textContent).toContain(`${T1} 하나뿐이라 그대로 사용 (입력란 없음)`); expect(qa('.wline .wt-input')).toHaveLength(0); // single connection: no input
    await click(tog('hit', T2));
    expect(qa('.wline .wt-input').map((i) => i.dataset.col)).toEqual([T1, T2]); expect(q('.wline .wnum').textContent).toMatch(/^분자: .*× \[.*\] \+ .*× \[.*\]/);
    await click(tog('hit', 'trial_count', 'den'));
    expect(q('.wline .wden').textContent).toMatch(/^분모: trial_count × \[/); expect(q('.wline .wnum')).not.toBe(q('.wline .wden'));
  });
  it('the result line recomputes after a toggle and after a typed weight; 미정 stays 가중치 미설정, never 0', async () => {
    await open(baseDoc());
    await click(tog('hit', T1)); expect(q('.wline .wresult').textContent).toBe('결과: 가중치 미설정');
    await click(q('.mx-fill-off[data-row="hit"]')); expect(q('.wline .wresult').textContent).not.toBe('결과: 가중치 미설정');
    const before = q('.wline .wresult').textContent;
    await click(tog('hit', T2)); // two items now, no denominator: weights as typed
    const w1 = q('.wt-input[data-col="' + T1 + '"]'); await typeIn(w1, '5');
    const mid = q('.wline .wresult').textContent; expect(mid).not.toBe(before);
    await typeIn(q('.wt-input[data-col="' + T1 + '"]'), '0'); // 0 disconnects: the weight input goes away, the toggle shows ○
    expect(tog('hit', T1).dataset.state).toBe('off'); expect(qa('.wline .wt-input').length).toBeLessThan(2);
    expect(q('.validation')).toBeTruthy();
  });
  it('saving writes a NEW version with the same document shape; the version in use does not change', async () => {
    const store = await open(baseDoc());
    const activeBefore = (await store.getActiveDesignerSettings()).settingsVersion;
    await click(tog('hit', T1)); q('.save-note').value = '행렬로 연결'; q('.save').click();
    await until(() => /저장했어요/.test(q('.save-status').textContent), 'saved');
    const list = await store.listDesignerSettings(); expect(list).toHaveLength(2);
    expect((await store.getActiveDesignerSettings()).settingsVersion).toBe(activeBefore);
    const saved = await store.getDesignerSettings(2); expect(saved.calcValueMaps[ACT].hit.num).toEqual({ [T1]: 1 });
    expect(Object.keys(saved).filter((k) => !['settingsVersion', 'savedAt', 'note'].includes(k)).sort()).toEqual(Object.keys(baseDoc()).filter((k) => !['settingsVersion', 'savedAt', 'note'].includes(k)).sort());
    expect(calls.filter((c) => !['getActiveDesignerSettings', 'listDesignerSettings', 'getDesignerSettings', 'saveDesignerSettings', 'describe', 'impact'].includes(c))).toEqual([]); // only the designer store paths (permissions stay server-side)
  });
  it('a cell typed in the folded table updates the matrix', async () => {
    await open(baseDoc());
    const input = q(`table[data-table="calcValueMaps/${ACT}/num"] input.cell[data-row="hit"][data-col="${T1}"]`); await typeIn(input, '2');
    expect(tog('hit', T1).dataset.state).toBe('on'); expect(q('.mx-fold').tagName).toBe('DETAILS');
  });
});

describe('②→요소 matrix', () => {
  const doc = () => {
    let s = baseDoc();
    s = applyTable(s, `calcValueMaps/${ACT}/num`, { cells: { hit: { [T1]: 1, [T2]: 0 } } });
    s = disconnectUnset(s, 'calcValueMaps', ACT, 'hit'); // ① row complete, so ②→요소 can calculate
    s = applyTable(s, 'activityElementLinks', { cells: { [ACT]: { sustained: 0.5 } } });
    return s;
  };
  it('rows are the six elements, columns the activity values; connected cells get a line with a result; an element without a link says so', async () => {
    await open(doc(), 'elements');
    expect(qa('.matrix-table tbody tr')).toHaveLength(6);
    await click(tog('sustained', 'hit')); expect(qa('.wline[data-row="sustained"]')).toHaveLength(1); expect(q('.wline[data-row="sustained"]').textContent).toContain('하나뿐이라 그대로 사용');
    expect(q('.wline[data-row="sustained"] .wresult').textContent).toMatch(/^결과: [\d.]+$/); // the only ② value is connected: calculated at once
    await click(tog('inhibition', 'hit')); await click(q('.mx-fill-off[data-row="inhibition"]'));
    expect(q('.wline[data-row="inhibition"] .wresult').textContent).toBe('결과: 가중치 미설정'); // no 활동–요소 연결 for 억제 -> gate (the existing rule)
    expect(q('.weight-rule').textContent).toContain(WEIGHT_RULE_TEXT);
  });
  it('indicator tables and the activity score page are left as they were (no matrix there)', async () => {
    await open(doc(), 'indicators'); expect(q('.matrix-section')).toBeNull(); expect(q('table[data-table^="indicatorMaps"]')).toBeTruthy();
  });
});
