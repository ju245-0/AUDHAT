// What the allocation needs, made from stored session records (raw data) and the designer settings. PURE: records come in as an argument
// (the caller reads them through src/storage), nothing is stored, scores are derived on the fly like everywhere else.
//   -> { elementScores: { element: { value, type, status } }, activityScores: { activity: 0..100 }, usesExample }
// An element score is the link-weighted mean of the activities' element results. Only results whose inputs are all RATES (accuracy type) are
// marked type 'rate' (they may enter the ranking); a result built from time (ms) or count values is typed 'time_ms' / 'other' and never ranks.
import { STATUS } from '../scoring_v3/constants.js';
import { evaluateWithSettings } from './evaluate.js';
import { hasExample } from './example.js';
import { retagRecord } from './retag.js';
import { MAIN_ELEMENT_IDS } from './allocation.js';

const KST_OFFSET_MINUTES = 540;
export const dayOfRecord = (recordedAt, offsetMinutes = KST_OFFSET_MINUTES) => {
  const ms = Date.parse(recordedAt);
  return Number.isNaN(ms) ? null : new Date(ms + offsetMinutes * 60000).toISOString().slice(0, 10);
};

/** 'rate' when every value the element row reads is a rate, 'time_ms' when any is a time, else 'other'. */
function elementType(designer, activityId, elementId, values) {
  const row = designer?.elementMaps?.[activityId]?.[elementId];
  const refs = [...Object.entries(row?.num ?? {}), ...Object.entries(row?.den ?? {})].filter(([, w]) => typeof w === 'number' && w > 0).map(([k]) => values?.[k]?.type);
  if (refs.length === 0) return 'other';
  if (refs.includes('time_ms')) return 'time_ms';
  return refs.every((t) => t === 'rate') ? 'rate' : 'other';
}

export function allocationInputs({ designer, sessionRecords, beforeDate, offsetMinutes = KST_OFFSET_MINUTES }) {
  const byActivity = new Map();
  for (const r of sessionRecords ?? []) {
    if (r.kind !== 'session' || r.partial || (r.data?.status && r.data.status !== 'completed')) continue;
    const day = dayOfRecord(r.recordedAt, offsetMinutes);
    if (day === null || (beforeDate && day >= beforeDate)) continue;
    (byActivity.get(r.activityId) ?? byActivity.set(r.activityId, []).get(r.activityId)).push(r);
  }
  const activityScores = {}; const parts = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, []]));
  let usesExample = false;
  for (const [act, recs] of byActivity) {
    const units = recs.flatMap((r) => retagRecord(r, designer).units);
    let ev;
    try { ev = evaluateWithSettings(designer, act, units); } catch { continue; }
    if (ev.activityScore?.status === STATUS.OK && Number.isFinite(ev.activityScore.value)) { activityScores[act] = ev.activityScore.value; if (hasExample(designer, act, 'score')) usesExample = true; }
    for (const e of MAIN_ELEMENT_IDS) {
      const r = ev.elements[e];
      if (r?.status !== STATUS.OK || !Number.isFinite(r.value)) continue;
      const link = designer?.activityElementLinks?.[act]?.[e];
      if (!(typeof link === 'number' && link > 0)) continue;
      parts[e].push({ value: r.value, weight: link, type: elementType(designer, act, e, ev.values) });
      if (hasExample(designer, act, 'element')) usesExample = true;
    }
  }
  const elementScores = {};
  for (const e of MAIN_ELEMENT_IDS) {
    const rates = parts[e].filter((p) => p.type === 'rate');
    const others = parts[e].filter((p) => p.type !== 'rate');
    if (rates.length) {
      const w = rates.reduce((s, p) => s + p.weight, 0);
      elementScores[e] = { value: rates.reduce((s, p) => s + p.value * p.weight, 0) / w, type: 'rate', status: 'ok' };
    } else elementScores[e] = { value: others.length ? others[0].value : null, type: others[0]?.type ?? 'rate', status: others.length ? 'ok' : 'unset' };
  }
  return { elementScores, activityScores, usesExample };
}
