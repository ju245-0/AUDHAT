// One answer from the participant: speech (on-device recognition) or keyboard, through the recognizer interface of src/speech/.
// The answer window ends when the participant presses Enter (or the screen button), or when maxMs has passed (auto submit), or when the
// attempt is aborted (interruption / skip / session abort: the answer is thrown away and the abort reason is re-thrown).
//
//   const a = await captureAnswer({ ui, speech, mode, prompt, maxMs, keyTarget, clock, wait, signal })
//   a = { result, submitBy: 'enter'|'button'|'timeout', submitMs, openedMs, autoSubmitted }
//
// ui.openAnswer({ mode, prompt, maxMs }) -> { element, setInterim(text), setStatus(text), onSubmit(cb), close() }   (src/ui/runScreen.js)
// PRIVACY: nothing is recorded from the microphone here. The recognizer gives text and event times; only those are kept.
import { abortableWait } from './framework/clock.js';

const ENTER_CODES = new Set(['Enter', 'NumpadEnter']);

/** True for an Enter that submits: not while an IME composes (that Enter only confirms the composition). Chrome / Firefox flag that keydown isComposing = true;
 *  Safari ends the composition first and sends keyCode 229 with isComposing false: both are covered. */
export const isSubmitEnter = (event) => ENTER_CODES.has(event?.code) && !event.isComposing && event.keyCode !== 229 && !event.repeat;

export async function captureAnswer({ ui, speech, mode, prompt, maxMs, keyTarget = globalThis.window, clock, wait = abortableWait, signal }) {
  const box = ui?.openAnswer?.({ mode, prompt, maxMs }) ?? null;
  if (mode === 'keyboard' && !box?.element) throw new TypeError('keyboard input needs a text field (ui.openAnswer)');
  const recognizer = speech.createRecognizer(mode, { element: box?.element });
  const local = new AbortController();
  const both = signal ? AbortSignal.any([signal, local.signal]) : local.signal;
  let onKey = null;
  let submitted = null;
  const submit = new Promise((resolve) => { submitted = resolve; });
  const done = (by, atMs) => submitted({ by, atMs });
  try {
    recognizer.start({
      onInterim: (text) => box?.setInterim?.(text),
      onError: (error) => box?.setStatus?.(`음성 인식 오류: ${error.code}`),
    });
    const openedMs = clock.now();
    onKey = (event) => { if (isSubmitEnter(event)) { event.preventDefault?.(); done('enter', event.timeStamp); } };
    keyTarget.addEventListener('keydown', onKey);
    box?.onSubmit?.(() => done('button', clock.now()));
    const timeout = maxMs > 0 ? wait(maxMs, both).then(() => ({ by: 'timeout', atMs: clock.now() }), () => new Promise(() => {})) : new Promise(() => {});
    const abort = new Promise((_, reject) => { if (signal?.aborted) reject(signal.reason); else signal?.addEventListener('abort', () => reject(signal.reason), { once: true }); });
    const end = await Promise.race([submit, timeout, abort]);
    local.abort(); // stops the pending timeout
    const result = await recognizer.finish();
    return { result, submitBy: end.by, submitMs: end.atMs, openedMs, autoSubmitted: end.by === 'timeout' };
  } catch (error) {
    recognizer.abort();
    throw error;
  } finally {
    local.abort();
    if (onKey) keyTarget.removeEventListener('keydown', onKey);
    box?.close?.();
  }
}

/**
 * Text that is scored. Speech never types a comma: for a question that wants more than one answer unit and has no comma, a transcript of exactly
 * that many words is read as one unit per word  [ASSUMPTION]. Keyboard text and everything else is used as it is.
 */
export function scoringText(text, unitCount, inputMode) {
  if (inputMode !== 'speech' || unitCount < 2 || text.includes(',')) return text;
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length === unitCount ? words.join(',') : text;
}

/** Fields of one answer that go into raw (the transcript IS raw data; no audio exists). */
export function answerRaw(a, { trialId, inputMode, stimulusEndMs }) {
  const r = a.result;
  return {
    type: 'answer', trialId, inputMode, recognizer: r.recognizer, text: r.text, alternatives: r.alternatives, segments: r.segments,
    stimulusEndMs, openedMs: a.openedMs, submitBy: a.submitBy, submitMs: a.submitMs, autoSubmitted: a.autoSubmitted, timing: r.timing,
    timingNote: r.timingNote, error: r.error,
  };
}

/** Keyboard: exact first-key latency from the end of the stimulus; speech: null (the recognizer events are approximate, see timingNote). */
export function keyboardLatencyMs(result, stimulusEndMs) {
  const t = result.timing?.firstKeydownMs ?? null;
  return result.inputMode === 'keyboard' && t !== null && stimulusEndMs !== null ? Math.max(0, t - stimulusEndMs) : null;
}

/** Approximate speech start (first interim result) from the end of the stimulus: includes the recognizer latency. Null for the keyboard. */
export function speechOnsetApproxMs(result, stimulusEndMs) {
  const t = result.timing?.firstInterimMs ?? result.timing?.firstResultMs ?? null;
  return result.inputMode === 'speech' && t !== null && stimulusEndMs !== null ? Math.max(0, t - stimulusEndMs) : null;
}

/** Both latencies of a SAVED raw answer entry (re-scoring uses this; nothing derived is stored as the source of truth). */
export function latenciesOf(answer) {
  const pseudo = { inputMode: answer.inputMode, timing: answer.timing };
  return { rtMs: keyboardLatencyMs(pseudo, answer.stimulusEndMs ?? null), speechOnsetApproxMs: speechOnsetApproxMs(pseudo, answer.stimulusEndMs ?? null) };
}
