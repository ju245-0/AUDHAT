// Shape / direction switch (모양 방향 바꾸기, id shape_direction_switch) wired to the shared framework.
// Per trial: [cue voice "모양" / "방향"] -> prep time -> stimulus voice ("세모 위" ...) -> response window -> trial gap.
// Keys: shape rule: triangle = pad 5 ("t"), square = pad 2 ("s"); direction rule: up = pad 6 ("wu"), down = pad 3 ("wd").
//
// Raw saved: {type:'block', trialId, practice, windowLensMs, trials:[...]}, {type:'press', ...}; presented: role 'cue' / 'stimulus' per trial index.
// A stimulus clip that is missing (square-up has no usable file) is replaced by a WebAudio beep and its trial is marked invalid.
import { abortableWait, speechBoundsMs } from '../framework/index.js';
import { playScript } from '../framework/scriptPlayer.js';
import { addPressesRaw, guarded, onsetsOf, presentedOf, pressesOf } from '../common.js';
import { DIRECTION_WORD, SHAPE_WORD, generate, keyUnderRule, practiceTrials } from './trials.js';
import { tagTrials } from './tagging.js';

export const ACTIVITY_ID = 'shape_direction_switch';
export const GUIDE_TEXT = '먼저 "모양" 또는 "방향"이라는 말이 나와요. 그 말을 기억해 두었다가, 뒤에 나오는 소리에 맞게 키를 누르세요. 모양이면 세모는 5번 키, 네모는 2번 키. 방향이면 위는 6번 키, 아래는 3번 키예요. 새 말이 나올 때까지 같은 규칙을 계속 쓰세요. 먼저 연습을 해 볼게요.';
export const cueClipId = (rule) => `sds_cue_${rule}`;
export const stimClipId = (shape, direction) => `sds_stim_${shape}_${direction}`;
const NAMES = { square: '네모', triangle: '세모', up: '위', down: '아래' };
const RULE_NAMES = { shape: '모양', direction: '방향' };

export function createShapeSwitchActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
}) {
  const winEnd = settings.responseWindowMs[1];
  const prepMs = settings.level.prepS * 1000;
  const itiMs = settings.level.itiS * 1000;
  let practice = [];
  let blocks = [];
  const buffers = new Map();
  const wordOnsets = new Map(); // stimulus clip id -> { shapeMs, directionMs, source }

  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };

  /** Word onsets inside a stimulus clip: speech part split by syllables (2 for the shape word, 1 for the direction word). PROVISIONAL. */
  async function estimateWords(shape, direction) {
    const id = stimClipId(shape, direction);
    if (wordOnsets.has(id)) return wordOnsets.get(id);
    let lead = 0; let end = settings.stimulusDurationMsFallback;
    if (material.has(id)) {
      const buffer = await loadBuffer(id);
      end = buffer.duration * 1000; // the DECODED length (the manifest has no duration for these clips)
      if (buffer?.getChannelData) ({ startMs: lead, endMs: end } = speechBoundsMs(buffer.getChannelData(0), buffer.sampleRate, settings.speechThresholdDb));
    }
    const shapeSyll = SHAPE_WORD[shape].length;
    const total = shapeSyll + DIRECTION_WORD[direction].length;
    const w = { shapeMs: lead, directionMs: lead + ((end - lead) * shapeSyll) / total, source: 'estimate' };
    wordOnsets.set(id, w);
    return w;
  }

  async function describeTrials(trials) {
    const out = [];
    for (const t of trials) {
      const w = await estimateWords(t.shape, t.direction);
      const sid = stimClipId(t.shape, t.direction);
      out.push({
        index: t.index, rule: t.rule, cueRule: t.cueRule, cueType: t.cueType, position: t.position, shape: t.shape, direction: t.direction,
        stimulusWord: t.stimulusWord, correct: t.correct, otherRuleCorrect: keyUnderRule(t, t.rule === 'shape' ? 'direction' : 'shape'),
        practice: t.practice, phase: t.phase, placeholder: !material.has(sid), wordOnsets: { shapeMs: w.shapeMs, directionMs: w.directionMs, source: w.source },
        cueClipId: t.cueRule && material.has(cueClipId(t.cueRule)) ? cueClipId(t.cueRule) : null, stimClipId: material.has(sid) ? sid : null,
      });
    }
    return out;
  }

  /** Timed script of one trial list: events and the planned length of every trial window. */
  function scriptOf(described) {
    const events = []; const lens = [];
    let t = settings.leadInMs;
    described.forEach((d, i) => {
      const start = t;
      if (d.cueRule) {
        events.push({ id: `c${i}`, role: 'cue', index: i, clipId: d.cueClipId, atMs: t, placeholder: { frequency: 440 } });
        t += (d.cueClipId ? buffers.get(d.cueClipId).duration * 1000 : settings.cueDurationMsFallback) + prepMs;
      }
      events.push({ id: `s${i}`, role: 'stimulus', index: i, clipId: d.stimClipId, atMs: t, placeholder: { frequency: 880 } });
      t += winEnd + itiMs;
      lens.push(t - start);
    });
    return { events, lens, endMs: t };
  }

  return {
    id: ACTIVITY_ID,
    blocks: () => blocks,

    async load(ctx) {
      practice = settings.practiceEnabled ? practiceTrials(seed, settings.generator) : [];
      blocks = Array.from({ length: volume.blocks }, (_, b) => generate(volume.itemsPerBlock, settings.level.cueInterval, seed + b, settings.generator));
      ctx.recorder.set('sessionSeed', seed);
      const needed = new Set([...practice, ...blocks.flat()].flatMap((t) => [stimClipId(t.shape, t.direction), t.cueRule ? cueClipId(t.cueRule) : null]).filter(Boolean));
      for (const id of needed) if (material.has(id)) await loadBuffer(id);
    },

    async intro(ctx) { await guarded(ui.showGuide?.(GUIDE_TEXT), ctx.signal); },

    async practice(ctx) {
      if (practice.length === 0) return;
      const result = await ctx.runProblem('practice', (run) => playBlock(ctx, 'practice', practice, true, run));
      if (settings.practiceShowCorrectAnswer && !result?.skipped) {
        const lines = practice.map((t) => `${RULE_NAMES[t.rule]}: ${t.stimulusWord}  →  ${NAMES[t.rule === 'shape' ? t.shape : t.direction]}`);
        await guarded(ui.showPracticeFeedback?.(lines), ctx.signal);
      }
    },

    blockCount: () => volume.blocks,
    async runBlock(ctx, b) { await ctx.runProblem(`b${b + 1}`, (run) => playBlock(ctx, `b${b + 1}`, blocks[b], false, run)); },
    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playBlock(ctx, trialId, trials, isPractice, { signal, attempt }) {
    const described = await describeTrials(trials);
    const script = scriptOf(described);
    ui.showStatus?.('playing', { text: '단서를 기억하고, 소리에 맞게 키를 누르세요.' });
    const run = await playScript({ audio: ctx.audio, clock: ctx.clock, loadBuffer, events: script.events, endMs: script.endMs, keyTarget, wait, signal });
    const presented = presentedOf(trialId, run.events, (id) => material.sha256(id));
    const result = unitsOfBlock({ trialId, trials: described, windowLensMs: script.lens }, presented, run.presses, settings);
    ctx.recorder.addRaw({ type: 'block', trialId, practice: isPractice, windowLensMs: script.lens, trials: described });
    addPressesRaw(ctx, trialId, run.presses);
    presented.forEach((p) => ctx.recorder.addPresented(p));
    result.forEach((u) => ctx.recorder.addUnit(u));
    trials.forEach(() => ctx.completeTrial());
    if (onJudgment && !isPractice) {
      await guarded(onJudgment({ trialId, attempt, units: result, presses: run.presses, onsets: run.events.filter((e) => e.role === 'stimulus').map((e) => e.onsetMs), windows: { responseWindowMs: settings.responseWindowMs } }), signal);
    }
    return { units: result };
  }
}

/** Units of one block from the described trials, the presented onsets and the presses (used live and for re-scoring). */
export function unitsOfBlock(block, presented, presses, settings) {
  const stimOnsets = onsetsOf(presented, block.trialId, 'stimulus');
  const firstOnset = block.trials.map((d, i) => {
    const cue = presented.find((p) => p.trialId === block.trialId && p.role === 'cue' && p.index === i);
    return cue ? (cue.onsetPerfMs ?? cue.scheduledMs) : stimOnsets[i];
  });
  const windows = firstOnset.map((a, i) => [a, i + 1 < firstOnset.length ? firstOnset[i + 1] : a + block.windowLensMs[i]]);
  return tagTrials(block.trials, stimOnsets, windows, presses, { responseWindowMs: settings.responseWindowMs }, { trialId: block.trialId });
}

/** Re-make the units from a SAVED record: must equal the saved units. */
export function rescoreUnits(record) {
  const { raw, presented, settings } = record.data;
  return raw.filter((r) => r.type === 'block').flatMap((block) => unitsOfBlock(block, presented, pressesOf(raw, block.trialId), settings));
}
