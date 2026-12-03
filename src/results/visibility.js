// Which kinds of results a participant may see. PURE. A versioned part of the designer settings document: settings.resultVisibility.
import config from '../config/resultVisibility.json';

export const VISIBILITY_KEYS = Object.freeze(['activityScores', 'elementScores', 'processingSpeedMs', 'trend']);
export const VISIBILITY_DEFAULTS = Object.freeze({ ...config.defaults });
export const VISIBILITY_PROVISIONAL = config.provisional === true;
export const VISIBILITY_LABELS = Object.freeze({ ...config.labels });
export const RESULT_TEXTS = Object.freeze({ ...config.texts });

/** The four flags in force: the document's block over the defaults (a missing or non-boolean value falls back to the default). */
export function resultVisibilityOf(settings) {
  const v = settings?.resultVisibility;
  return Object.fromEntries(VISIBILITY_KEYS.map((k) => [k, typeof v?.[k] === 'boolean' ? v[k] : VISIBILITY_DEFAULTS[k]]));
}

/** Test / demo / check modes are designer and admin tools: they always show the activity scores (the flags only govern participants). */
export const visibilityFor = (mode, settings) => ((mode ?? 'regular') === 'regular' ? resultVisibilityOf(settings) : { ...VISIBILITY_DEFAULTS, activityScores: true });

/** The 추이 tab exists when `trend` is on AND at least one of the activity / element scores is visible (processing speed alone is not enough). */
export const trendTabVisible = (mode, settings) => { const v = visibilityFor(mode, settings); return Boolean(v.trend && (v.activityScores || v.elementScores)); };

/** Errors of a `resultVisibility` block ([] = ok). */
export function validateResultVisibility(v) {
  if (v === undefined) return [];
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return ['resultVisibility는 { activityScores, elementScores, processingSpeedMs, trend } 모양이어야 해요'];
  const errors = [];
  for (const [k, val] of Object.entries(v)) {
    if (!VISIBILITY_KEYS.includes(k)) errors.push(`resultVisibility.${k}: 알 수 없는 항목이에요`);
    else if (typeof val !== 'boolean') errors.push(`resultVisibility.${k}: 켬/끔(true/false)이어야 해요`);
  }
  return errors;
}
