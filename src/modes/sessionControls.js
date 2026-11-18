// Mode behaviors during an activity: skip, records panel, abort, judgment panel, check notes.
// Each behavior is one flag in src/config/modeBehaviors.json; a control whose flag is off refuses to work (and the screen hides it).
//
//   const controls = createSessionControls({ mode, ctxRef })   // ctxRef: () => runner ctx of the running session
//   controls.available()          -> { skip, records, abort, judgmentPanel, checkNotes }
//   controls.skip()               skips the current problem (raw: {type:'skipped', value:'skip'}, no scoring unit)
//   controls.openRecords()        pauses (the current problem restarts after the panel is closed) and returns what is recorded so far
//   controls.abort()              ends the session; the framework saves a partial record
//   controls.setCheckNotes(text) / getCheckNotes()
import { behaviorsFor } from './modes.js';

export function createSessionControls({ mode, ctxRef, behaviors = behaviorsFor(mode) }) {
  let checkNotes = '';
  const need = (flag, what) => { if (!behaviors[flag]) throw new Error(`${what} is not available in ${mode} mode`); };
  return {
    behaviors,
    available() {
      return {
        skip: behaviors.skipButton, records: behaviors.recordsPanel, abort: behaviors.abortAllowed,
        judgmentPanel: behaviors.judgmentPanel, checkNotes: behaviors.checkNotes,
      };
    },
    skip() { need('skipButton', 'Skip'); ctxRef()?.skipCurrent(); },
    /** What has been recorded so far (a copy). Interrupts the current problem so nothing runs while the panel is open. */
    openRecords() {
      need('recordsPanel', 'The records panel');
      const ctx = ctxRef();
      ctx?.interrupt('records_panel');
      return ctx ? ctx.recorder.snapshot() : null;
    },
    abort() { need('abortAllowed', 'Abort'); ctxRef()?.abort(); },
    setCheckNotes(text) { need('checkNotes', 'Check notes'); if (typeof text !== 'string') throw new TypeError('notes must be a string'); checkNotes = text; },
    /** undefined when the mode has no notes (so the record has no data.checkNotes field at all). */
    getCheckNotes() { return behaviors.checkNotes ? checkNotes : undefined; },
  };
}
