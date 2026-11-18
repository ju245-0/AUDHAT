// The screen shown while voice reaction runs: status text, reference replay, mode controls (Skip / 기록 / 중단),
// records panel, judgment panel (check mode) and the single check-mode note. Minimal plain UI, Korean text.
import { blockEndNodes, participationNodes } from '../flow/flowScreens.js';
import { h, mount } from './dom.js';

const STATUS_TEXT = {
  reference: '목표 목소리를 들어 보세요.',
  playing: '대화를 듣고, 목소리가 바뀌면 O(5번 키) 또는 X(2번 키)를 누르세요.',
  between: '잠시 쉬어요. 다음 문제를 기다려 주세요.',
  skipped: '이 문제를 건너뛰었어요.',
};

const tagText = (u) => u.tags.join('+');

/**
 * @param {HTMLElement} root
 * @param {object} options
 * @param {object} options.controls   from createSessionControls (available(), skip(), openRecords(), abort(), setCheckNotes())
 * @param {string} options.title      activity name
 */
export function createRunScreen(root, { controls, title, wait }) {
  const available = controls.available();
  let snapshot = null; // what the records panel shows (taken when the 기록 button is pressed)
  const status = h('p', { class: 'status', 'aria-live': 'polite' }, '');
  const area = h('div', { class: 'run-area' });
  const overlay = h('div', { class: 'overlay', hidden: true });
  const notes = available.checkNotes
    ? h('textarea', { class: 'check-notes', rows: 4, placeholder: '사용하며 느낀 점(불편한 점, 결과에 대한 것 등)을 자유롭게 적어 주세요. 세션 전체에 대한 메모 하나입니다.', oninput: (e) => controls.setCheckNotes(e.target.value) })
    : null;
  const bar = h('div', { class: 'controls' },
    available.skip ? h('button', { type: 'button', class: 'skip', onclick: () => controls.skip() }, '건너뛰기') : null,
    available.records ? h('button', { type: 'button', class: 'records', onclick: () => { snapshot = controls.openRecords(); } }, '기록') : null,
    available.abort ? h('button', { type: 'button', class: 'abort', onclick: () => controls.abort() }, '중단') : null);
  mount(root, h('h2', {}, title), status, area, bar, notes, overlay);

  const showOverlay = (...nodes) => { overlay.hidden = false; mount(overlay, ...nodes); };
  const hideOverlay = () => { overlay.hidden = true; mount(overlay); };
  const clickPromise = (label, cls = 'next') => new Promise((resolve) => {
    area.append(h('button', { type: 'button', class: cls, onclick: (e) => { e.target.remove(); resolve(); } }, label));
  });

  return {
    /** framework ui: called when a problem was interrupted. A records panel stays until closed; other reasons ask for a click. */
    async waitForResume(reason) {
      if (reason === 'records_panel') {
        return new Promise((resolve) => {
          showOverlay(
            h('h3', {}, '지금까지의 기록'),
            h('pre', { class: 'records-view' }, JSON.stringify(snapshot, null, 2)),
            h('p', { class: 'note' }, '닫으면 현재 문제가 처음부터 다시 시작돼요.'),
            h('button', { type: 'button', class: 'close', onclick: () => { hideOverlay(); resolve(); } }, '닫고 계속하기'));
        });
      }
      return new Promise((resolve) => {
        showOverlay(h('p', {}, '화면이 가려졌거나 다른 창으로 이동해서 현재 문제를 처음부터 다시 시작해요.'),
          h('button', { type: 'button', class: 'resume', onclick: () => { hideOverlay(); resolve(); } }, '계속하기'));
      });
    },
    /** activity ui */
    showGuide(text) {
      mount(area, h('p', { class: 'guide' }, text));
      status.textContent = '';
      return clickPromise('확인', 'guide-ok');
    },
    showStatus(phase, info = {}) {
      status.textContent = info.text ?? (phase === 'between' ? `${STATUS_TEXT.between} (${info.seconds}초)` : (STATUS_TEXT[phase] ?? ''));
      if (phase !== 'reference') area.replaceChildren();
    },
    waitReference({ canReplay }) {
      return new Promise((resolve) => {
        const buttons = [];
        if (canReplay) buttons.push(h('button', { type: 'button', class: 'replay', onclick: () => { area.replaceChildren(); resolve('replay'); } }, '다시 듣기 (1번)'));
        buttons.push(h('button', { type: 'button', class: 'start-problem', onclick: () => { area.replaceChildren(); resolve('start'); } }, '시작'));
        mount(area, ...buttons);
      });
    },
    /** Daily flow: the block-end screen (count, reward message, 계속하기). The mode buttons are hidden while it is shown (legacy: only during the activity). */
    showBlockEnd(info) {
      status.textContent = '';
      bar.hidden = true;
      return new Promise((resolve) => {
        mount(area, ...blockEndNodes(info, () => { area.replaceChildren(); bar.hidden = Boolean(info.last); resolve(); }, wait));
      });
    },
    /** Daily flow: the participation rating after the activity; resolves with 1-5 (the participant's own answer). */
    askParticipation({ name }) {
      status.textContent = '';
      bar.hidden = true;
      return new Promise((resolve) => { mount(area, ...participationNodes(name, (value) => { area.replaceChildren(); resolve(value); })); });
    },
    /** Practice answers (shown after practice; practice is never scored). */
    showPracticeFeedback(lines) {
      mount(area, h('h3', {}, '연습 정답'), h('ul', { class: 'practice-answers' }, lines.map((l) => h('li', {}, l))));
      return clickPromise('확인', 'practice-ok');
    },
    /** check mode: after each problem show tags per unit, key events with times and the window values used. */
    showJudgment({ trialId, units, presses, onsets, windows }) {
      return new Promise((resolve) => {
        showOverlay(
          h('h3', {}, `문제 ${trialId} 판정`),
          h('table', { class: 'judgment' },
            h('thead', {}, h('tr', {}, ['단위', '태그', '반응시간(ms)', '상세'].map((t) => h('th', {}, t)))),
            h('tbody', {}, units.map((u) => h('tr', {},
              h('td', {}, u.id), h('td', {}, tagText(u)), h('td', {}, u.measures.rt_ms === null || u.measures.rt_ms === undefined ? '-' : Math.round(u.measures.rt_ms)),
              h('td', {}, JSON.stringify(u.attrs)))))),
          h('h4', {}, '키 입력(시각, ms)'),
          h('ul', { class: 'key-events' }, presses.map((p) => h('li', {}, `${p.key}  @ ${Math.round(p.timeStamp)}`))),
          h('h4', {}, '소리 시작 시각(ms)'),
          h('p', {}, onsets.map((t) => Math.round(t)).join(', ')),
          h('h4', {}, '사용한 창 값(ms)'),
          h('pre', {}, JSON.stringify(windows, null, 2)),
          h('button', { type: 'button', class: 'judgment-next', onclick: () => { hideOverlay(); resolve(); } }, '다음'));
      });
    },
    /** check mode: show the end of the run and wait until the tester presses the button (the note is saved with the record). */
    waitForNotes(text) {
      status.textContent = `${text} 메모를 확인한 뒤 아래 버튼을 눌러 저장하세요.`;
      area.replaceChildren(); bar.hidden = true;
      return new Promise((resolve) => area.append(h('button', { type: 'button', class: 'check-done', onclick: () => { area.replaceChildren(); resolve(); } }, '메모 저장하고 끝내기')));
    },
    finish(text) { status.textContent = text; area.replaceChildren(); bar.hidden = true; },
  };
}
