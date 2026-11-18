// App screens and the flow between them. Start screen (participant code + hidden mode code) -> regular: "오늘의 활동";
// test / demo: settings screen; check: pick ONE activity -> run -> done.
import { budget } from '../activities/budgetConfig.js';
import { ACTIVITY_MODULES, hasModule } from '../activities/registry.js';
import { fitVolume, formatEstimate } from '../activities/timeBudget.js';
import { createAudioPlayback, runActivity } from '../activities/framework/index.js';
import { MODE_LABEL_KO, behaviorsFor, modeForCode, userIdFor, validateParticipantCode } from '../modes/modes.js';
import { itemsForActivity } from '../modes/personalization.js';
import { createSettingsModel } from '../modes/testSettings.js';
import { createSessionControls } from '../modes/sessionControls.js';
import { exportRecords, exportToJson, downloadJson } from '../storage/index.js';
import { h, mount } from './dom.js';
import { createRunScreen } from './runScreen.js';

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 * @param {object} options.services { storage, personalization, getAudioContext(), createProvider(mode), clock, win, doc, activities, download? }
 */
export function createApp({ root, services }) {
  const state = { mode: 'regular', participantCode: '' };
  const readyActivities = () => services.activities.filter((a) => a.status === 'ready');
  const nameOf = (id) => services.activities.find((a) => a.id === id)?.name ?? id;

  /** Wrap a screen with the mode banner: full-width for test, small corner label for demo. */
  function frame(...content) {
    const b = behaviorsFor(state.mode);
    mount(root, h('main', { class: 'wrap' },
      b.banner === 'full' ? h('div', { class: 'banner banner-full' }, `${MODE_LABEL_KO[state.mode]} 모드`) : null,
      b.banner === 'corner' ? h('div', { class: 'banner banner-corner' }, `${MODE_LABEL_KO[state.mode]} 모드`) : null,
      ...content));
  }

  // ---------------------------------------------------------------- start
  function showStart() {
    state.mode = 'regular';
    const error = h('p', { class: 'error', role: 'alert' }, '');
    const codeInput = h('input', { type: 'text', id: 'participant-code', placeholder: '참가자 코드', autocomplete: 'off', value: state.participantCode });
    const modeError = h('p', { class: 'error mode-error', role: 'alert' }, '');
    const modeInput = h('input', { type: 'password', id: 'mode-code', autocomplete: 'off', placeholder: '코드' });
    const modeBox = h('div', { class: 'mode-box', hidden: true }, modeInput,
      h('button', { type: 'button', class: 'mode-confirm', onclick: () => enterMode(modeInput, modeError) }, '확인'), modeError);
    frame(
      h('h1', {}, 'AUDHAT 웹'),
      h('p', { class: 'note' }, '모든 기록은 이 브라우저 안에서만 처리되며 서버로 전송되지 않습니다.'),
      h('label', {}, '참가자 코드 ', codeInput),
      h('button', { type: 'button', class: 'start', onclick: () => {
        const check = validateParticipantCode(codeInput.value);
        if (!check.ok) { error.textContent = check.error; return; }
        state.participantCode = codeInput.value.trim();
        showToday();
      } }, '시작하기'),
      error,
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'mode-toggle link', onclick: () => { modeBox.hidden = !modeBox.hidden; } }, '테스트 모드'),
        h('button', { type: 'button', class: 'export link', onclick: exportAll }, '기록 내보내기')),
      modeBox);
  }

  async function exportAll() {
    const doc = await exportRecords(services.storage);
    (services.download ?? downloadJson)(exportToJson(doc));
  }

  function enterMode(input, errorEl) {
    const mode = modeForCode(input.value);
    if (!mode) { errorEl.textContent = '코드가 올바르지 않습니다.'; input.value = ''; return; }
    state.mode = mode;
    if (mode === 'check') showCheckPicker(); else showSettings();
  }

  // ---------------------------------------------------------------- regular: 오늘의 활동
  async function showToday() {
    const userId = userIdFor('regular', state.participantCode);
    const todays = await services.personalization.getTodaysActivities(userId);
    let chosen = null;
    const start = h('button', { type: 'button', class: 'start-today', disabled: true, onclick: async () => {
      await services.personalization.onPreferenceSelected(userId, chosen);
      await runPlan(todays.map((id) => ({ activityId: id, preferred: id === chosen })), 'regular', userId);
    } }, '시작');
    frame(
      h('h2', {}, '오늘의 활동'),
      h('ul', { class: 'list' }, todays.map((id) => h('li', { class: 'card' },
        h('label', {}, h('input', { type: 'radio', name: 'preferred', value: id, onchange: () => { chosen = id; start.disabled = false; } }), ` ${nameOf(id)}`)))),
      h('p', {}, '오늘 가장 마음에 드는 활동을 골라주세요.'),
      start);
  }

  // ---------------------------------------------------------------- test / demo: settings
  async function showSettings() {
    const provider = services.createProvider(state.mode);
    const itemStimulusS = {}; const capacities = {};
    for (const a of readyActivities()) {
      const mod = ACTIVITY_MODULES[a.id];
      const m = await mod.load(provider);
      itemStimulusS[a.id] = mod.itemStimulusS(m);
      capacities[a.id] = mod.capacity(m);
    }
    const model = createSettingsModel({ activities: readyActivities(), budget, itemStimulusS, capacities });
    const render = () => {
      const warnings = model.warnings();
      frame(
        h('h2', {}, `${MODE_LABEL_KO[state.mode]} 모드 설정`),
        h('ul', { class: 'list settings' }, model.rows.map((r) => h('li', { class: 'card', 'data-activity': r.id },
          h('label', {}, h('input', { type: 'checkbox', class: 'sel', checked: r.selected, onchange: (e) => { model.setSelected(r.id, e.target.checked); render(); } }), ` ${r.name}`),
          h('span', { class: 'row-controls' },
            h('button', { type: 'button', class: 'up', 'aria-label': '위로', onclick: () => { model.moveUp(r.id); render(); } }, '▲'),
            h('button', { type: 'button', class: 'down', 'aria-label': '아래로', onclick: () => { model.moveDown(r.id); render(); } }, '▼'),
            h('label', {}, '블록 ', h('input', { type: 'number', class: 'blocks', min: 1, max: 20, value: r.blocks, onchange: (e) => { model.setBlocks(r.id, e.target.value); render(); } })),
            h('label', {}, '블록당 문제 ', h('input', { type: 'number', class: 'items', min: 1, max: 60, value: r.itemsPerBlock, onchange: (e) => { model.setItemsPerBlock(r.id, e.target.value); render(); } })),
            h('span', { class: 'estimate' }, `예상 ${formatEstimate(r.estimatedSeconds)}`))))),
        warnings.length ? h('ul', { class: 'warnings' }, warnings.map((w) => h('li', {}, w))) : null,
        h('button', { type: 'button', class: 'run-plan', disabled: model.plan().length === 0, onclick: () => runPlan(model.plan().map((p) => ({ activityId: p.activityId, volume: { blocks: p.blocks, itemsPerBlock: Math.max(1, Math.floor(p.items / p.blocks)) } })), state.mode, userIdFor(state.mode)) }, '시작'),
        h('button', { type: 'button', class: 'back link', onclick: showStart }, '처음으로'));
    };
    render();
  }

  // ---------------------------------------------------------------- check: one activity
  function showCheckPicker() {
    let chosen = null;
    const go = h('button', { type: 'button', class: 'run-check', disabled: true, onclick: () => runPlan([{ activityId: chosen }], 'check', userIdFor('check')) }, '점검 시작');
    frame(
      h('h2', {}, '점검 모드: 활동 하나를 고르세요'),
      h('ul', { class: 'list' }, readyActivities().map((a) => h('li', { class: 'card' },
        h('label', {}, h('input', { type: 'radio', name: 'check-activity', value: a.id, onchange: () => { chosen = a.id; go.disabled = false; } }), ` ${a.name}`)))),
      go,
      h('button', { type: 'button', class: 'back link', onclick: showStart }, '처음으로'));
  }

  // ---------------------------------------------------------------- run
  async function runPlan(entries, mode, userId) {
    for (const entry of entries) {
      const { aborted, failed } = await runOne(entry, mode, userId);
      if (failed) return; // an error screen is already shown
      if (aborted) break;
    }
    frame(h('h2', {}, '수고하셨습니다.'), h('p', {}, '기록이 이 브라우저에 저장되었어요.'), h('button', { type: 'button', class: 'home', onclick: showStart }, '처음으로'));
  }

  function runOne(entry, mode, userId) {
    return new Promise((resolve) => {
      if (!hasModule(entry.activityId)) throw new Error(`activity "${entry.activityId}" is not available yet`);
      const name = nameOf(entry.activityId);
      frame(h('h2', {}, name), h('p', {}, '소리가 나오는 활동이에요. 준비되면 시작 버튼을 눌러 주세요.'),
        h('button', { type: 'button', class: 'begin', onclick: () => begin(entry, mode, userId, name).then(resolve) }, '시작'));
    });
  }

  async function begin(entry, mode, userId, name) {
    const audio = createAudioPlayback({ audioContext: services.getAudioContext() });
    const msg = h('p', { class: 'error', role: 'alert' }, '');
    try {
      await audio.unlock(); // from the click
    } catch (error) {
      frame(h('h2', {}, name), h('p', { class: 'error' }, `소리를 재생할 수 없어요. 브라우저의 소리 허용을 확인한 뒤 다시 시도해 주세요. (${error.message})`),
        h('button', { type: 'button', class: 'home', onclick: showStart }, '처음으로'));
      return { aborted: true, failed: true };
    }
    const provider = services.createProvider(mode);
    const mod = ACTIVITY_MODULES[entry.activityId];
    const material = await mod.load(provider);
    const settings = mod.settings();
    const volume = entry.volume ?? (() => {
      const f = fitVolume(budget, entry.activityId, { itemStimulusS: mod.itemStimulusS(material), capacity: mod.capacity(material) });
      return { blocks: f.blocks, itemsPerBlock: itemsForActivity(f.itemsPerBlock, entry.activityId, entry.preferred ? entry.activityId : null) /* [ASSUMPTION] the extra goes on items per block; it is 0 by default */ };
    })();
    let ctxHolder = null;
    const controls = createSessionControls({ mode, ctxRef: () => ctxHolder });
    mount(root); // clear the previous screen
    const stage = h('main', { class: 'wrap' }, msg);
    const b = behaviorsFor(mode);
    if (b.banner !== 'none') stage.prepend(h('div', { class: `banner banner-${b.banner}` }, `${MODE_LABEL_KO[mode]} 모드`));
    const runRoot = h('section', { class: 'run' });
    stage.append(runRoot);
    root.append(stage);
    const screen = createRunScreen(runRoot, { controls, title: name });
    const activity = mod.create({
      material, provider, volume, settings, keyTarget: services.win, wait: services.wait,
      ui: { showGuide: screen.showGuide, showStatus: screen.showStatus, waitReference: screen.waitReference, showPracticeFeedback: screen.showPracticeFeedback },
      onJudgment: b.judgmentPanel ? screen.showJudgment : undefined,
    });
    try {
      const result = await runActivity({
        activity, services: { clock: services.clock, audio, storage: services.storage, ui: { waitForResume: screen.waitForResume }, doc: services.doc, win: services.win },
        identity: { userId, mode }, settings, stimulusSetVersion: await provider.stimulusSetVersion(entry.activityId),
        getCheckNotes: () => controls.getCheckNotes(), onContext: (c) => { ctxHolder = c; },
        // check mode: let the tester finish the ONE note before the record is saved
        beforeSave: mode === 'check' ? ({ aborted }) => screen.waitForNotes(aborted ? '중단했어요.' : '활동이 끝났어요.') : undefined,
      });
      screen.finish(result.aborted ? '중단했어요. 지금까지의 기록이 저장되었어요.' : '활동이 끝났어요.');
      return result;
    } catch (error) {
      screen.finish(`문제가 생겨 활동을 멈췄어요: ${error.message}`);
      runRoot.append(h('button', { type: 'button', class: 'home', onclick: showStart }, '처음으로'));
      return { aborted: true, failed: true };
    }
  }

  return { start: showStart, state };
}
