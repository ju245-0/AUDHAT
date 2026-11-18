// Cheongbaek flags (청기백기, id cheongbaek_flags) wired to the shared framework.
// Flow: guide -> practice (answers shown afterwards, never scored) -> blocks of instructions spoken at a fixed interval.
// Keys: the four flag keys of the pad (blue up / down, white up / down). The participant's voice is never recorded.
//
// Raw data saved: {type:'block', trialId, practice, intervalMs, items:[{itemId, kind, text, expected, forbidden, parts, clipId, decisionMs, decisionSource}]},
// {type:'press', trialId, key, timeStamp}; presented: one entry per instruction (role 'instruction', index); units from tagging.js.
import { abortableWait, speechBoundsMs } from '../framework/index.js';
import { playScript } from '../framework/scriptPlayer.js';
import { addPressesRaw, guarded, onsetsOf, presentedOf, pressesOf } from '../common.js';
import { clipIdOf, generate, practiceItems } from './items.js';
import { tagInstructions } from './tagging.js';

export const ACTIVITY_ID = 'cheongbaek_flags';
export const GUIDE_TEXT = '지시를 듣고 맞는 깃발 키를 누르세요. "청기 올려" 처럼 하라고 하면 그 키를 누르고, "올리지 마" 처럼 하지 말라고 하면 누르지 마세요. 두 개를 말하면 말한 순서대로 누르세요. 먼저 연습을 해 볼게요.';
const PAD_HELP = '청기 올려 = 4번, 청기 내려 = 1번, 백기 올려 = 6번, 백기 내려 = 3번';
const NAMES = { bu: '청기 올려', bd: '청기 내려', wu: '백기 올려', wd: '백기 내려' };

/**
 * @param {object} options
 * @param {object} options.material  { has(clipId), durationMs(clipId), sha256(clipId), settings }  (see registry)
 * @param {{blocks:number, itemsPerBlock:number}} options.volume
 * @param {object} options.settings  legacy settings (src/stimuli/legacy/cheongbaek_flags.settings.json)
 */
export function createCheongbaekActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
}) {
  const intervalMs = settings.level.intervalS * 1000;
  let practice = [];
  let blockItems = [];
  const buffers = new Map();
  const decisions = new Map(); // itemId -> {decisionMs[], source}

  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };

  /** Decision point of every part: speech part of the clip split by syllables (the legacy estimate; PROVISIONAL). */
  function estimateDecision(item, buffer, durationMs) {
    let lead = 0; let tail = 0;
    if (buffer?.getChannelData) {
      const { startMs, endMs } = speechBoundsMs(buffer.getChannelData(0), buffer.sampleRate, settings.speechThresholdDb);
      lead = startMs; tail = Math.max(0, durationMs - endMs);
    }
    const speech = Math.max(durationMs - lead - tail, 1);
    const per = speech / item.nSyllables;
    return { decisionMs: item.parts.map((p) => lead + per * p.decisionSyllable), source: 'estimate' };
  }

  async function prepare(items) {
    for (const item of items) {
      const clipId = clipIdOf(item);
      if (decisions.has(item.itemId)) continue;
      const hasClip = material.has(clipId);
      const buffer = hasClip ? await loadBuffer(clipId) : null;
      // the DECODED length is used (the manifest has no duration for these clips)
      const d = estimateDecision(item, buffer, buffer ? buffer.duration * 1000 : 3000);
      decisions.set(item.itemId, d);
    }
  }

  const describe = (item) => {
    const clipId = clipIdOf(item);
    const d = decisions.get(item.itemId);
    return {
      itemId: item.itemId, kind: item.kind, text: item.text, expected: item.expected, forbidden: item.forbidden, parts: item.parts,
      clipId: material.has(clipId) ? clipId : null, decisionMs: d.decisionMs, decisionSource: d.source,
    };
  };

  return {
    id: ACTIVITY_ID,
    blocks: () => blockItems,

    async load(ctx) {
      practice = settings.practiceTrials > 0 ? practiceItems(settings.practiceTrials) : [];
      blockItems = Array.from({ length: volume.blocks }, (_, b) => generate(volume.itemsPerBlock, settings.level.negationRatio, settings.level.compoundRatio, seed + b));
      ctx.recorder.set('sessionSeed', seed);
      await prepare([...practice, ...blockItems.flat()]);
    },

    async intro(ctx) {
      await guarded(ui.showGuide?.(`${GUIDE_TEXT}\n(${PAD_HELP})`), ctx.signal);
    },

    async practice(ctx) {
      if (practice.length === 0) return;
      const result = await ctx.runProblem('practice', (run) => playBlock(ctx, 'practice', practice, true, run));
      if (settings.practiceShowCorrectAnswer && !result?.skipped) {
        const lines = practice.map((it) => `${it.text}  →  ${it.expected.map((a) => NAMES[a]).join(' → ') || '누르지 않기'}`);
        await guarded(ui.showPracticeFeedback?.(lines), ctx.signal);
      }
    },

    blockCount: () => volume.blocks,

    async runBlock(ctx, b) {
      await ctx.runProblem(`b${b + 1}`, (run) => playBlock(ctx, `b${b + 1}`, blockItems[b], false, run));
    },

    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playBlock(ctx, trialId, items, isPractice, { signal, attempt }) {
    const described = items.map(describe);
    const events = described.map((d, i) => ({ id: `i${i}`, role: 'instruction', index: i, clipId: d.clipId, atMs: settings.leadInMs + i * intervalMs, placeholder: { frequency: 523 } }));
    ui.showStatus?.('playing', { text: '지시를 듣고 키를 누르세요.' });
    const run = await playScript({
      audio: ctx.audio, clock: ctx.clock, loadBuffer, events, endMs: settings.leadInMs + items.length * intervalMs, keyTarget, wait, signal,
    });
    const presented = presentedOf(trialId, run.events, (id) => material.sha256(id));
    const onsetItems = described.map((d, i) => ({ ...d, onsetMs: run.events[i].onsetMs }));
    const units = tagInstructions(onsetItems, run.presses, { chatterMs: settings.chatterMs, intervalMs }, { trialId, practice: isPractice });
    ctx.recorder.addRaw({ type: 'block', trialId, practice: isPractice, intervalMs, leadInMs: settings.leadInMs, items: described });
    addPressesRaw(ctx, trialId, run.presses);
    presented.forEach((p) => ctx.recorder.addPresented(p));
    units.forEach((u) => ctx.recorder.addUnit(u));
    items.forEach(() => ctx.completeTrial());
    if (onJudgment && !isPractice) await guarded(onJudgment({ trialId, attempt, units, presses: run.presses, onsets: run.events.map((e) => e.onsetMs), windows: { intervalMs, chatterMs: settings.chatterMs } }), signal);
    return { units };
  }
}

/** Re-make the units from a SAVED record (raw + presented + settings): must equal the saved units. */
export function rescoreUnits(record) {
  const { raw, presented } = record.data;
  return raw.filter((r) => r.type === 'block').flatMap((block) => {
    const onsets = onsetsOf(presented, block.trialId, 'instruction');
    const items = block.items.map((it, i) => ({ ...it, onsetMs: onsets[i] }));
    return tagInstructions(items, pressesOf(raw, block.trialId), { chatterMs: record.data.settings.chatterMs, intervalMs: block.intervalMs }, { trialId: block.trialId, practice: block.practice });
  });
}
