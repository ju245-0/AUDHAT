// What the 「입력 버튼 :」 line of the activity start screen shows for one activity (PURE; the table is src/config/inputButtons.json).
// Key activities: the emoji of the keys. Text / speech activities: 「음성」 (the normal way), or 「키보드 자판」 only when the regular input method is
// 'keyboard'. A speech activity that falls back to the keyboard during a session still shows what it normally uses.
import table from '../config/inputButtons.json';
import inputConfig from '../config/inputMethod.json';

/** @returns {{ text: string, label: string }} text = what is drawn; label = the spoken name for screen readers */
export function inputButtonsOf(activityId, { method = inputConfig.method } = {}) {
  const row = table.activities[activityId];
  if (!row) return { text: '', label: '' };
  if (row.kind === 'speech') { const text = method === 'keyboard' ? table.keyboardText : table.speechText; return { text, label: text }; }
  return { text: row.display, label: row.label };
}
