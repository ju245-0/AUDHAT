// Activity lifecycle: load -> intro -> practice -> blocks -> finish -> dispose. Everything is cancellable.
//
// An activity is a plain object (every step optional except runBlock):
//   { id,
//     async load(ctx), async intro(ctx), async practice(ctx),
//     blockCount(ctx) -> number,
//     async runBlock(ctx, blockIndex),          // calls ctx.runProblem(trialId, fn) for each problem
//     async finish(ctx), dispose(ctx) }
//
// ctx (made by the runner): { activityId, mode, userId, sessionId, signal, clock, audio, recorder, services, runProblem,
//                             completeTrial, isAborted, abort }
//
// Block end (daily flow): after EVERY block (the last one too) the runner awaits services.ui.blockEnd({ completed, total, last }, signal)
// when the UI provides it; an abort during that wait ends the session like any other abort (a partial record is saved).
//
// Interruptions (tab hidden / window blurred): ONE path. The current problem attempt is cancelled, sound is stopped, the attempt
// is marked in raw ({type:'interruption', ...}), the UI is asked to wait for a click (services.ui.waitForResume), and the SAME
// problem runs again from its start. The cancelled attempt's units are never used.
import { InterruptedError, SessionAbortError, SkipProblemError, raceAbort } from './clock.js';
import focusConfig from '../../config/focusLossBehavior.json';
import { buildSessionRecord, collectEnv, createRecorder, newSessionId } from './recorder.js';

/** 'restart' | 'record' | 'ignore': what a focus loss does for this mode while a problem runs (src/config/focusLossBehavior.json). */
export function focusLossPolicy(mode, running, config = focusConfig) {
  const value = running ? config.runningActivityProblem?.[mode] : config.otherScreens;
  return ['restart', 'record', 'ignore'].includes(value) ? value : 'ignore';
}

/** Calls onInterrupt(reason) when the page is hidden or the window loses focus. Returns { stop() }. */
export function watchInterruptions({ doc = globalThis.document, win = globalThis.window, onInterrupt }) {
  const onVisibility = () => { if (doc.visibilityState === 'hidden') onInterrupt('hidden'); };
  const onBlur = () => onInterrupt('blur');
  doc?.addEventListener('visibilitychange', onVisibility);
  win?.addEventListener('blur', onBlur);
  return { stop() { doc?.removeEventListener('visibilitychange', onVisibility); win?.removeEventListener('blur', onBlur); } };
}

/**
 * @param {object} options
 * @param {object} options.activity
 * @param {object} options.services   { clock, audio, ui, provider?, storage?, doc?, win? }
 *   ui: { waitForResume?(reason) }       (optional; without it the problem restarts at once)
 * @param {object} options.identity   { userId, mode }
 * @param {object} [options.settings] saved in the record (the windows etc. the session ran with)
 * @param {string} [options.stimulusSetVersion]
 * @param {AbortSignal} [options.signal]  aborts the session (a partial record is saved)
 * @param {Function} [options.getCheckNotes]  check mode: returns the free-text note at the end
 * @param {Function} [options.beforeSave]  awaited after the activity ended and before the record is built (check mode: the tester finishes the note).
 *                                         It may return { evaluation } (raw answers of the activity evaluation, saved as data.evaluation).
 * @param {Function} [options.shouldSave]  ({aborted, failed}) => boolean; false = the record is built but not saved (regular mode: 처음으로 ends the session without a partial record)
 * @param {boolean} [options.captureFailure=false]  true (the daily flow): an error thrown by the activity does not propagate; the partial record is saved
 *                                         with data.status 'failed', data.errorOccurred true, data.error (message) and the result has failed: true
 * @param {object} [options.extraData]    plain fields added to data (the daily flow adds data.flow = { dailySessionId, order }); never derived scores
 * @param {Function} [options.onContext]  called once with ctx (the mode controls use it to skip / interrupt / abort)
 * @param {boolean} [options.save=true]
 * @returns {Promise<{record, aborted, recordId}>}
 */
export async function runActivity({
  activity, services, identity, settings = {}, stimulusSetVersion, signal, getCheckNotes, onContext, beforeSave, extraData, captureFailure = false, save = true, shouldSave,
}) {
  const sessionAbort = new AbortController();
  const outer = signal;
  const onOuterAbort = () => sessionAbort.abort(new SessionAbortError('aborted by user'));
  if (outer?.aborted) onOuterAbort(); else outer?.addEventListener('abort', onOuterAbort, { once: true });

  const recorder = createRecorder();
  const sessionId = newSessionId();
  let attemptAbort = null;
  let currentTrialId = null;
  const interruptions = [];

  const ctx = {
    activityId: activity.id, mode: identity.mode, userId: identity.userId, sessionId, settings,
    signal: sessionAbort.signal, clock: services.clock, audio: services.audio, recorder, services,
    isAborted: () => sessionAbort.signal.aborted,
    abort: () => sessionAbort.abort(new SessionAbortError('aborted by user')),
    completeTrial: () => recorder.completeTrial(),
    checkpoint() { if (sessionAbort.signal.aborted) throw sessionAbort.signal.reason; },
    /** Cut the current problem short the same way a hidden tab does (used by the records panel); it restarts after resume. */
    interrupt: (reason) => { if (!attemptAbort) return false; attemptAbort.abort(new InterruptedError(reason)); return true; },
    /** Skip the current problem (test / demo). It is recorded in raw as skipped with value "skip" and produces no unit. */
    skipCurrent: () => attemptAbort?.abort(new SkipProblemError()),
    /** Run one problem; if the page gets interrupted it is run again from the start. fn({signal, attempt}).
     *  Returns {skipped:true} when the problem was skipped. */
    async runProblem(trialId, fn) {
      currentTrialId = trialId;
      for (let attempt = 1; ; attempt += 1) {
        ctx.checkpoint();
        attemptAbort = new AbortController();
        const both = AbortSignal.any([sessionAbort.signal, attemptAbort.signal]);
        try {
          return await fn({ signal: both, attempt });
        } catch (error) {
          if (sessionAbort.signal.aborted) throw sessionAbort.signal.reason;
          if (error instanceof SkipProblemError || (both.aborted && both.reason instanceof SkipProblemError)) {
            services.audio?.stopAll();
            recorder.addRaw({ type: 'skipped', trialId, value: 'skip', attempt, atMs: services.clock.now() });
            return { skipped: true };
          }
          if (!(error instanceof InterruptedError) && !(both.reason instanceof InterruptedError && both.aborted)) throw error;
          const reason = (error instanceof InterruptedError ? error : both.reason).reason;
          services.audio?.stopAll();
          const mark = { type: 'interruption', trialId, attempt, reason, atMs: services.clock.now() };
          recorder.addRaw(mark);
          interruptions.push(mark);
          await raceAbort(services.ui?.waitForResume?.(reason, sessionAbort.signal), sessionAbort.signal);
        } finally {
          attemptAbort = null;
        }
      }
    },
  };

  // Watchdog support: when an abort does not finish in time the UI saves the partial record NOW (data.status 'aborted', data.abortForced true)
  // and walks away; if the activity unwinds later, nothing is saved a second time.
  let forced = null;
  ctx.forceSave = async () => {
    if (forced) return forced;
    const record = buildSessionRecord({
      activityId: activity.id, userId: identity.userId, mode: identity.mode, sessionId, stimulusSetVersion, recorder,
      env: collectEnv({ audio: services.audio, now: services.clock.now }), settings, aborted: true,
      checkNotes: getCheckNotes ? getCheckNotes() : undefined, extraData: { ...extraData, abortForced: true },
    });
    const mustSave = save && (shouldSave ? shouldSave({ aborted: true, failed: false }) : true);
    const recordId = mustSave && services.storage ? await services.storage.saveRecord(record) : null;
    forced = { record, aborted: true, recordId, sessionId, failed: false, forced: true };
    return forced;
  };

  onContext?.(ctx);
  // The ONE place that reacts to a focus loss (blur / hidden tab), through the policy in src/config/focusLossBehavior.json.
  const watcher = watchInterruptions({
    doc: services.doc, win: services.win,
    onInterrupt: (reason) => {
      const policy = focusLossPolicy(identity.mode, attemptAbort !== null);
      if (policy === 'restart') attemptAbort.abort(new InterruptedError(reason));
      else if (policy === 'record') recorder.addRaw({ type: 'focusLoss', reason, atMs: services.clock.now(), mode: identity.mode, trialId: currentTrialId }); // nothing else changes
    },
  });

  let aborted = false;
  let failure = null; // an activity error: what was recorded is saved as a partial record with data.status 'failed'
  try {
    await activity.load?.(ctx);
    ctx.checkpoint();
    await activity.intro?.(ctx);
    ctx.checkpoint();
    await activity.practice?.(ctx);
    const blocks = activity.blockCount(ctx);
    for (let b = 0; b < blocks; b += 1) {
      ctx.checkpoint();
      await activity.runBlock(ctx, b);
      await raceAbort(services.ui?.blockEnd?.({ completed: b + 1, total: blocks, last: b + 1 === blocks }, sessionAbort.signal), sessionAbort.signal);
    }
    await activity.finish?.(ctx);
  } catch (error) {
    if (error instanceof SessionAbortError) aborted = true;
    else if (captureFailure) failure = { message: String(error?.message ?? error), stack: typeof error?.stack === 'string' ? error.stack : null, error };
    else throw error;
  } finally {
    watcher.stop();
    outer?.removeEventListener('abort', onOuterAbort);
    services.audio?.stopAll();
    try { await activity.dispose?.(ctx); } catch { /* dispose must never hide the result */ }
  }

  if (forced) return forced; // the watchdog already saved the partial record
  const before = await beforeSave?.({ aborted: aborted || Boolean(failure), failed: Boolean(failure) }); // (not cancellable: the session is over)
  const record = buildSessionRecord({
    activityId: activity.id, userId: identity.userId, mode: identity.mode, sessionId, stimulusSetVersion, recorder,
    env: collectEnv({ audio: services.audio, now: services.clock.now }), settings, aborted, failure,
    checkNotes: getCheckNotes ? getCheckNotes() : undefined, evaluation: before?.evaluation, extraData,
  });
  const mustSave = save && (shouldSave ? shouldSave({ aborted, failed: Boolean(failure) }) : true);
  const recordId = mustSave && services.storage ? await services.storage.saveRecord(record) : null;
  return { record, aborted, recordId, sessionId, failed: Boolean(failure), error: failure ? failure.error : undefined };
}
