// Thin DOM for the screens of the daily flow that stand alone (the block-end and participation screens live in the run screen,
// src/ui/runScreen.js). Every screen that waits returns a promise that settles on the click. No logic here: texts come from
// src/config/flowTexts.json and the numbers from the flow controller. No scores are shown anywhere.
import texts from '../config/flowTexts.json';
import { h } from '../ui/dom.js';

const fill = (template, values) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), template);

/** Face buttons + 다음 (shared by the run screen). Resolves with the chosen number 1-5. */
export function participationNodes(name, onSubmit) {
  const t = texts.participation;
  let chosen = null;
  const next = h('button', { type: 'button', class: 'participation-next', disabled: true, onclick: () => onSubmit(chosen) }, t.next);
  const faces = t.faces.map((f) => h('button', {
    type: 'button', class: 'face', 'data-value': f.value, 'aria-pressed': 'false',
    onclick: (e) => {
      chosen = f.value;
      for (const b of faces) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      next.disabled = false;
    },
  }, h('span', { class: 'mood', 'aria-hidden': 'true' }, f.mood), h('span', { class: 'face-name' }, f.name)));
  return [h('h3', {}, fill(t.titleTemplate, { name })), h('p', {}, t.question), h('div', { class: 'faces' }, faces), next];
}

export function blockEndNodes({ completed, total, message }, onContinue) {
  const t = texts.blockEnd;
  return [
    h('div', { class: 'block-count' }, fill(t.countTemplate, { M: completed, N: total })),
    h('p', { class: 'block-done' }, t.doneLabel),
    h('p', { class: 'reward', 'aria-live': 'polite' }, message),
    h('button', { type: 'button', class: 'block-continue', onclick: onContinue }, t.continueButton),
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
          h('button', { type: 'button', class: 'begin', onclick: () => { onStart?.(); resolve(); } }, t.startButton),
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
          h('button', { type: 'button', class: 'daily-submit', onclick: () => resolve(box.value.trim()) }, t.submit));
      });
    },
    resultsReady() {
      return new Promise((resolve) => {
        const t = texts.resultsReady;
        frame(h('h2', {}, t.title), h('button', { type: 'button', class: 'results-open', onclick: resolve }, t.button));
      });
    },
    /** One card per activity, one after another (no total, no score). */
    results(cards) {
      return new Promise((resolve) => {
        const t = texts.results;
        let i = 0;
        const render = () => {
          const last = i >= cards.length - 1;
          frame(h('h2', {}, fill(t.summaryTemplate, { n: cards.length })),
            cards.length ? h('p', { class: 'result-card' }, `${cards[i].name}: ${cards[i].text}`) : null,
            h('button', { type: 'button', class: 'result-next', onclick: () => { if (last) resolve(); else { i += 1; render(); } } }, last ? t.confirm : t.next));
        };
        render();
      });
    },
    sessionEnd({ text, error }, onHome) {
      frame(h('h2', {}, '수고하셨습니다.'), h('p', {}, text ?? texts.sessionEnd.interrupted),
        error ? h('p', { class: 'error' }, error) : null,
        h('button', { type: 'button', class: 'home', onclick: onHome }, texts.sessionEnd.toStart));
    },
    /** Regular mode home: today, streak, this week, tabs. */
    home({ userId, summary, hasRecords }, { onToday, onRecords, onSwitchUser, onExport }) {
      const t = texts.home;
      frame(
        h('h2', {}, t.title), h('p', { class: 'note' }, userId),
        h('p', { class: 'today-summary' }, summary.todayCompleted > 0 ? fill(t.todayDoneTemplate, { n: summary.todayCompleted }) : t.todayNone),
        h('p', { class: 'streak' }, fill(t.streakTemplate, { n: summary.streak })),
        h('p', { class: 'note' }, t.weekLabel),
        h('p', { class: 'week' }, summary.week.map((d) => (d.participated ? '●' : '○')).join(' ')),
        h('div', { class: 'tabs' },
          h('button', { type: 'button', class: 'tab-today', onclick: onToday }, t.todayTab),
          h('button', { type: 'button', class: 'tab-records', disabled: !hasRecords, onclick: onRecords }, t.recordsTab)),
        h('div', { class: 'small-row' },
          h('button', { type: 'button', class: 'switch-user link', onclick: onSwitchUser }, t.switchUser),
          h('button', { type: 'button', class: 'export link', onclick: onExport }, t.export)));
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
