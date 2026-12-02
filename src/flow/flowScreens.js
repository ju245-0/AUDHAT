// Thin DOM for the screens of the daily flow that stand alone (the block-end and participation screens live in the run screen,
// src/ui/runScreen.js). Every screen that waits returns a promise that settles on the click. No logic here: texts come from
// src/config/flowTexts.json and the numbers from the flow controller. No scores are shown anywhere.
import resultTexts from '../config/flowResultTexts.json';
import texts from '../config/flowTexts.json';
import { h } from '../ui/dom.js';
import { RESULT_TEXTS } from '../results/visibility.js';

const fill = (template, values) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), template);

/** Face buttons + 다음 (shared by the run screen). Resolves with the chosen number 1-5. */
export function participationNodes(name, onSubmit) {
  const t = texts.participation;
  let chosen = null;
  const next = h('button', { type: 'button', class: 'participation-next', 'data-advance': '', disabled: true, onclick: () => onSubmit(chosen) }, t.next);
  const faces = t.faces.map((f) => h('button', {
    type: 'button', class: 'face', 'data-value': f.value, 'aria-pressed': 'false',
    onclick: (e) => {
      chosen = f.value;
      for (const b of faces) { const on = b === e.currentTarget; b.setAttribute('aria-pressed', String(on)); b.classList.toggle('selected', on); } // the chosen one is highlighted
      next.disabled = false;
    },
  }, h('span', { class: 'mood', 'aria-hidden': 'true' }, f.mood), h('span', { class: 'face-name' }, f.name)));
  return [h('h3', {}, fill(t.titleTemplate, { name })), h('p', {}, t.question), h('div', { class: 'faces' }, faces), next];
}

/**
 * Block-end screen. Legacy: 계속하기 stays OFF until the reward message has finished (voice). Here the message is text, so the button turns on
 * after `enableAfterMs` (an estimated reading time, or the clip length when there is a clip). `wait(ms)` makes the delay testable.
 */
export function blockEndNodes({ completed, total, message, enableAfterMs = 0 }, onContinue, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const t = texts.blockEnd;
  const button = h('button', { type: 'button', class: 'block-continue', 'data-advance': '', disabled: enableAfterMs > 0, onclick: onContinue }, t.continueButton);
  if (enableAfterMs > 0) wait(enableAfterMs).then(() => { button.disabled = false; });
  return [
    h('div', { class: 'block-count' }, fill(t.countTemplate, { M: completed, N: total })),
    h('p', { class: 'block-done' }, t.doneLabel),
    h('p', { class: 'reward', 'aria-live': 'polite' }, message),
    button,
  ];
}

export function createFlowScreens({ frame }) {
  return {
    /** Activity start screen. onStart runs INSIDE the click (the app unlocks the audio there). */
    activityStart({ name, blocks, minutes, deviceText }, onStart) {
      return new Promise((resolve) => {
        const t = texts.activityStart;
        frame(
          h('h2', {}, name),
          h('button', { type: 'button', class: 'begin', 'data-advance': '', onclick: () => { onStart?.(); resolve(); } }, t.startButton),
          h('p', { class: 'overview' }, fill(t.overview, { blocks, minutes })),
          deviceText ? h('p', { class: 'device note' }, deviceText) : null,
          h('p', { class: 'note' }, t.webSoundNote));
      });
    },
    dailyEvaluation() {
      return new Promise((resolve) => {
        const t = texts.dailyEvaluation;
        const box = h('textarea', { class: 'daily-text', rows: 6, placeholder: t.placeholder });
        frame(h('h2', {}, t.title), h('p', {}, t.prompt), box,
          h('button', { type: 'button', class: 'daily-submit', 'data-advance': '', onclick: () => resolve(box.value.trim()) }, t.submit));
      });
    },
    resultsReady() {
      return new Promise((resolve) => {
        const t = texts.resultsReady;
        frame(h('h2', {}, t.title), h('button', { type: 'button', class: 'results-open', 'data-advance': '', onclick: resolve }, t.button));
      });
    },
    /** ONE summary screen: one line per activity run today with its activity score (or 가중치 미설정 / (오류 발생)). No element values. */
    results(cards, visible = null) {
      const sec = visible?.sections ?? {};
      return new Promise((resolve) => {
        frame(h('h2', {}, resultTexts.title),
          h('ul', { class: 'list result-list' }, cards.map((c) => h('li', { class: `card result-card${c.failed ? ' failed' : ''}` }, `${c.name}: ${c.text}`, c.example ? h('small', { class: 'example-note' }, ` (${c.note})`) : null))),
          sec.elementScores ? h('ul', { class: 'list result-list result-elements' }, sec.elementScores.items.map((i) => h('li', { class: 'card result-card' }, `${i.name}: ${i.status === 'ok' ? Math.round(i.value) : '계산할 수 없어요'}`))) : null,
          sec.processingSpeed ? h('ul', { class: 'list result-list result-speed' }, sec.processingSpeed.activities.map((a) => h('li', { class: 'card result-card' }, `${a.name}: 평균 ${a.mean} ms${a.approx ? ' (근사값)' : ''}`))) : null,
          h('button', { type: 'button', class: 'result-next', onclick: resolve }, texts.results.confirm));
      });
    },
    /** An activity threw: a short message, then the next activity. */
    activityError({ name, message, stack }) {
      return new Promise((resolve) => {
        frame(h('h2', {}, name), h('p', { class: 'error', role: 'alert' }, resultTexts.errorMessage), message ? h('p', { class: 'error-detail note' }, message) : null,
          stack ? h('details', { class: 'error-stack' }, h('summary', {}, '자세히 보기 (스택)'), h('pre', { class: 'error-stack-text' }, stack)) : null,
          h('button', { type: 'button', class: 'error-next', 'data-advance': '', onclick: resolve }, resultTexts.errorNext));
      });
    },
    sessionEnd({ text, error }, onHome) {
      frame(h('h2', {}, '수고하셨습니다.'), h('p', {}, text ?? texts.sessionEnd.interrupted),
        error ? h('p', { class: 'error' }, error) : null,
        h('button', { type: 'button', class: 'home', onclick: onHome }, texts.sessionEnd.toStart));
    },
    /** Regular mode home: today, streak, this week, tabs. */
    home({ userId, summary, hasRecords }, { onToday, onRecords, onResults, onSwitchUser, onExport }) {
      const t = texts.home;
      frame(
        h('h2', {}, t.title), h('p', { class: 'note' }, userId),
        h('p', { class: 'today-summary' }, summary.todayCompleted > 0 ? fill(t.todayDoneTemplate, { n: summary.todayCompleted }) : t.todayNone),
        h('p', { class: 'streak' }, fill(t.streakTemplate, { n: summary.streak })),
        h('p', { class: 'note' }, t.weekLabel),
        h('p', { class: 'week' }, summary.week.map((d) => (d.participated ? '●' : '○')).join(' ')),
        h('div', { class: 'tabs' },
          h('button', { type: 'button', class: 'tab-today', onclick: onToday }, t.todayTab),
          h('button', { type: 'button', class: 'tab-records', disabled: !hasRecords, onclick: onRecords }, t.recordsTab),
          onResults ? h('button', { type: 'button', class: 'tab-results', onclick: onResults }, RESULT_TEXTS.tab) : null),
        h('div', { class: 'small-row' },
          h('button', { type: 'button', class: 'switch-user link', onclick: onSwitchUser }, t.switchUser),
          onExport ? h('button', { type: 'button', class: 'export link', onclick: onExport }, t.export) : null));
    },
    records({ list }, { onHome }) {
      const t = texts.records;
      frame(h('h2', {}, t.title), h('p', { class: 'note' }, t.participationLabel),
        list.length === 0 ? h('p', {}, t.empty) : h('ul', { class: 'list records-list' }, list.map((r) => h('li', { class: 'card' },
          r.status === 'interrupted' || r.status === 'aborted' ? fill(t.interruptedTemplate, { date: r.day }) : fill(t.completedTemplate, { date: r.day, n: r.completed })))),
        h('button', { type: 'button', class: 'back link', onclick: onHome }, texts.home.homeTab));
    },
  };
}
