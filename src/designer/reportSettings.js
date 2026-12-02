// Report settings of the designer document: settings.report = { pairs: [{ id, label?, left, right }], gapThreshold }. PURE.
// Versioned together with the rest of the document. While a part is empty the report uses src/config/reportDefaults.json, shown as "임시 기본값".
import defaults from '../config/reportDefaults.json';
import { ACTIVITY_IDS } from './dictionary.js';

export const MAX_PAIRS = 10;
export const DEFAULT_PAIRS = Object.freeze(defaults.pairs.map((p) => Object.freeze({ ...p })));
export const DEFAULT_GAP = defaults.gapThreshold;

/** What the report uses, and which parts are still the provisional defaults. */
export function reportSettingsOf(settings) {
  const r = settings?.report ?? {};
  const pairsSet = Array.isArray(r.pairs) && r.pairs.length > 0;
  const gapSet = typeof r.gapThreshold === 'number';
  return {
    pairs: (pairsSet ? r.pairs : DEFAULT_PAIRS).map((p) => ({ ...p })), pairsProvisional: !pairsSet,
    gapThreshold: gapSet ? r.gapThreshold : DEFAULT_GAP, gapProvisional: !gapSet,
  };
}

/** Errors of a `report` block ([] = ok). */
export function validateReportSettings(r) {
  if (r === undefined) return [];
  if (r === null || typeof r !== 'object' || Array.isArray(r)) return ['report는 { pairs, gapThreshold } 모양이어야 해요'];
  const errors = [];
  for (const k of Object.keys(r)) if (!['pairs', 'gapThreshold'].includes(k)) errors.push(`report.${k}: 알 수 없는 항목이에요`);
  if (r.gapThreshold !== undefined && !(typeof r.gapThreshold === 'number' && r.gapThreshold > 0 && r.gapThreshold <= 1)) errors.push('report.gapThreshold: 0보다 크고 1 이하인 숫자여야 해요(예: 0.15 = 15%p)');
  if (r.pairs !== undefined) {
    if (!Array.isArray(r.pairs)) errors.push('report.pairs는 목록이어야 해요');
    else {
      if (r.pairs.length > MAX_PAIRS) errors.push(`report.pairs: 짝은 최대 ${MAX_PAIRS}개예요`);
      const ids = new Set();
      r.pairs.forEach((p, i) => {
        const at = `report.pairs[${i}]`;
        if (p === null || typeof p !== 'object') { errors.push(`${at}: 객체여야 해요`); return; }
        for (const side of ['left', 'right']) if (!ACTIVITY_IDS.includes(p[side])) errors.push(`${at}.${side}: 알 수 없는 활동이에요`);
        if (p.left === p.right && p.left !== undefined) errors.push(`${at}: 같은 활동끼리는 짝이 될 수 없어요`);
        if (p.id !== undefined) { if (typeof p.id !== 'string' || ids.has(p.id)) errors.push(`${at}.id: 비어 있거나 겹쳐요`); else ids.add(p.id); }
        if (p.label !== undefined && typeof p.label !== 'string') errors.push(`${at}.label: 글자여야 해요`);
      });
    }
  }
  return errors;
}
