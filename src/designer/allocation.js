// Personalization allocation (개인화 배정): which activities to give a participant today. PURE and SHARED: no DOM, no storage, no clock, no random.
//
// NO weight value is decided here. The numbers that steer the choice (rank ratios, link weights, λ ...) come from the designer settings
// (doc.personalization + doc.activityElementLinks). The only built-in numbers are the research defaults the user named: rankRatios [6,5,4,3,3];
// the number of activities per day and the minutes per activity default to the EXISTING config values (passed in as `context.defaults`).
//
// settings (doc.personalization) — every cell is 3-state (null = unset -> the default below is used, a number = value):
//   rankRatios            [r1..r5]   target exposure ratio of the element ranked 1 (lowest score) .. 5 (highest)
//   elementsInRanking     ids        which MAIN elements are ranked (processing_speed is never ranked); null = all 5
//   activitiesPerDay      N          activities per day
//   minutesPerActivity    { act: n } minutes one activity takes (exposure = minutes x link weight)
//   startupDays           n          days of plain rotation at the start (before data exists)
//   recomputePolicy       'once'|'weekly'|'daily'   how often the element ranks are recomputed from the data
//   constraints           { avoidConsecutiveDays: bool, weeklyCapPerActivity: n|null }   (the same activity is never chosen twice in one day)
//   activityScoreInfluence λ         0 = off. Gains are multiplied by (1 + λ x (1 - activityScore/100)): among activities that serve the same element the LOWER score wins
//   tiebreak              [act ids]  order used when two candidates are equal
//   daySchedule           [{ fromDay, toDay, mode: 'all'|'rotation'|'allocation', count, minutes }]   by day number (day 1 = first day with history); empty = none
//
// allocateDay(settings, activityElementLinks, elementScores, activityScores, history, date, context) -> { activities, snapshot }
//   elementScores   { elementId: number | { value, type } }   only ratio/accuracy (type 'rate' | 'ratio') scores enter the ranking; 'time_ms' never does
//   activityScores  { activityId: number (0..100) | { value } }   missing = factor ignored for that activity
//   history         [{ date: 'YYYY-MM-DD', activities: [id | { id, minutes }] }]   days before `date` (entries on/after `date` are ignored, so the same day gives the same answer)
//   context         { defaults: { activitiesPerDay, minutes(activityId) }, settingsVersion, pool: [activity ids] }
import { ELEMENT_IDS } from '../scoring_v3/constants.js';
import { ACTIVITY_IDS } from './dictionary.js';

export const ALLOCATION_VERSION = 'alloc-1';
export const MAIN_ELEMENT_IDS = Object.freeze(ELEMENT_IDS.filter((e) => e !== 'processing_speed'));
export const DEFAULT_RANK_RATIOS = Object.freeze([6, 5, 4, 3, 3]);
export const RECOMPUTE_POLICIES = Object.freeze(['once', 'weekly', 'daily']);
export const SCHEDULE_MODES = Object.freeze(['all', 'rotation', 'allocation']);
export const RATIO_TYPES = Object.freeze(['rate', 'ratio', 'accuracy']);
/** Built-in fallbacks used only when neither the designer nor the config gives a value. */
const FALLBACK = Object.freeze({ activitiesPerDay: 3, minutes: 5, startupDays: 0, recomputePolicy: 'daily', lambda: 0 });

const isNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const EPS = 1e-9;

// ---------------------------------------------------------------- dates (pure string math, no clock)
const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (date) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
export const addDaysToDate = (date, n) => new Date((dayNumber(date) + n) * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

// ---------------------------------------------------------------- settings
/** A document's personalization part, always an object (missing = nothing set). */
export const personalizationOf = (settings) => (isObj(settings?.personalization) ? settings.personalization : {});

/** The effective settings: every unset cell replaced by its default. Nothing here is a decided weight. */
export function resolveAllocationSettings(p = {}, defaults = {}) {
  const per = isObj(p) ? p : {};
  const ranked = Array.isArray(per.elementsInRanking) ? MAIN_ELEMENT_IDS.filter((e) => per.elementsInRanking.includes(e)) : [...MAIN_ELEMENT_IDS];
  const ratios = ranked.map((_, i) => (isNum(per.rankRatios?.[i]) ? per.rankRatios[i] : DEFAULT_RANK_RATIOS[i]));
  const minutes = (act) => (isNum(per.minutesPerActivity?.[act]) ? per.minutesPerActivity[act] : (defaults.minutes?.(act) ?? FALLBACK.minutes));
  const tiebreak = Array.isArray(per.tiebreak) ? [...per.tiebreak.filter((a) => ACTIVITY_IDS.includes(a)), ...ACTIVITY_IDS.filter((a) => !per.tiebreak.includes(a))] : [...ACTIVITY_IDS];
  return {
    rankedElements: ranked, rankRatios: ratios,
    activitiesPerDay: isNum(per.activitiesPerDay) && per.activitiesPerDay >= 1 ? Math.floor(per.activitiesPerDay) : (defaults.activitiesPerDay ?? FALLBACK.activitiesPerDay),
    minutes,
    startupDays: isNum(per.startupDays) ? Math.floor(per.startupDays) : FALLBACK.startupDays,
    recomputePolicy: RECOMPUTE_POLICIES.includes(per.recomputePolicy) ? per.recomputePolicy : FALLBACK.recomputePolicy,
    avoidConsecutiveDays: per.constraints?.avoidConsecutiveDays !== false, // soft rule, on unless the designer turns it off
    weeklyCap: isNum(per.constraints?.weeklyCapPerActivity) && per.constraints.weeklyCapPerActivity >= 1 ? Math.floor(per.constraints.weeklyCapPerActivity) : null,
    lambda: isNum(per.activityScoreInfluence) ? per.activityScoreInfluence : FALLBACK.lambda,
    tiebreak,
    daySchedule: Array.isArray(per.daySchedule) ? per.daySchedule.filter((r) => isObj(r) && Number.isInteger(r.fromDay) && Number.isInteger(r.toDay) && SCHEDULE_MODES.includes(r.mode)) : [],
  };
}

/** { errors, warnings } for the personalization part of a settings document. Errors block saving; warnings do not. */
export function validatePersonalization(p) {
  const errors = []; const warnings = [];
  if (p === undefined || p === null) return { errors, warnings };
  if (!isObj(p)) return { errors: ['개인화 배정 설정이 객체가 아니에요'], warnings };
  const cell = (v, where) => { if (v !== null && v !== undefined && !isNum(v)) errors.push(`개인화 배정 ${where}: 숫자(0 이상) 또는 빈칸이어야 해요`); };
  if (p.rankRatios !== undefined && p.rankRatios !== null) {
    if (!Array.isArray(p.rankRatios) || p.rankRatios.length > 5) errors.push('개인화 배정 rankRatios: 길이 5 이하의 목록이어야 해요');
    else p.rankRatios.forEach((v, i) => cell(v, `rankRatios[${i + 1}]`));
  }
  if (p.elementsInRanking !== undefined && p.elementsInRanking !== null) {
    if (!Array.isArray(p.elementsInRanking) || p.elementsInRanking.some((e) => !MAIN_ELEMENT_IDS.includes(e))) errors.push('개인화 배정 elementsInRanking: 주요 요소 5개 중에서만 고를 수 있어요(정보처리속도는 제외)');
  }
  for (const k of ['activitiesPerDay', 'startupDays', 'activityScoreInfluence']) cell(p[k], k);
  if (isNum(p.activitiesPerDay) && p.activitiesPerDay < 1) errors.push('개인화 배정 activitiesPerDay: 1 이상이어야 해요');
  if (p.minutesPerActivity !== undefined && p.minutesPerActivity !== null) {
    if (!isObj(p.minutesPerActivity)) errors.push('개인화 배정 minutesPerActivity: 활동별 표여야 해요');
    else for (const [a, v] of Object.entries(p.minutesPerActivity)) { if (!ACTIVITY_IDS.includes(a)) errors.push(`개인화 배정 minutesPerActivity: 알 수 없는 활동 ${a}`); cell(v, `minutesPerActivity.${a}`); }
  }
  if (p.recomputePolicy !== undefined && p.recomputePolicy !== null && !RECOMPUTE_POLICIES.includes(p.recomputePolicy)) errors.push(`개인화 배정 recomputePolicy: ${RECOMPUTE_POLICIES.join(' / ')} 중 하나여야 해요`);
  if (p.constraints !== undefined && p.constraints !== null) {
    if (!isObj(p.constraints)) errors.push('개인화 배정 constraints: 객체여야 해요');
    else { cell(p.constraints.weeklyCapPerActivity, 'weeklyCapPerActivity'); const a = p.constraints.avoidConsecutiveDays; if (a !== undefined && a !== null && typeof a !== 'boolean') errors.push('개인화 배정 avoidConsecutiveDays: 예/아니오/미정'); }
  }
  if (p.tiebreak !== undefined && p.tiebreak !== null) {
    if (!Array.isArray(p.tiebreak) || p.tiebreak.some((a) => !ACTIVITY_IDS.includes(a)) || new Set(p.tiebreak).size !== p.tiebreak.length) errors.push('개인화 배정 tiebreak: 활동 ID 목록(중복 없이)이어야 해요');
  }
  if (p.daySchedule !== undefined && p.daySchedule !== null) {
    if (!Array.isArray(p.daySchedule)) errors.push('개인화 배정 daySchedule: 목록이어야 해요');
    else {
      p.daySchedule.forEach((r, i) => {
        const w = `daySchedule[${i + 1}]`;
        if (!isObj(r)) { errors.push(`개인화 배정 ${w}: 객체여야 해요`); return; }
        if (!Number.isInteger(r.fromDay) || !Number.isInteger(r.toDay) || r.fromDay < 1 || r.toDay < r.fromDay) errors.push(`개인화 배정 ${w}: fromDay/toDay는 1 이상의 정수, toDay ≥ fromDay`);
        if (!SCHEDULE_MODES.includes(r.mode)) errors.push(`개인화 배정 ${w}: mode는 ${SCHEDULE_MODES.join(' / ')}`);
        cell(r.count, `${w}.count`); cell(r.minutes, `${w}.minutes`);
      });
      const rows = p.daySchedule.filter((r) => isObj(r) && Number.isInteger(r.fromDay) && Number.isInteger(r.toDay));
      for (let i = 0; i < rows.length; i += 1) for (let j = i + 1; j < rows.length; j += 1) if (rows[i].fromDay <= rows[j].toDay && rows[j].fromDay <= rows[i].toDay) warnings.push(`개인화 배정 daySchedule: ${i + 1}번째와 ${j + 1}번째 날짜 범위가 겹쳐요(앞의 것이 먼저 적용돼요)`);
    }
  }
  return { errors, warnings };
}

// ---------------------------------------------------------------- links
const isLinkComplete = (row) => MAIN_ELEMENT_IDS.every((e) => isNum(row?.[e]));
/** Links are usable when every pool activity has all MAIN element cells set and at least one weight above 0. */
export function linksComplete(links, pool) {
  if (!isObj(links) || pool.length === 0) return false;
  return pool.every((a) => isLinkComplete(links[a]) && MAIN_ELEMENT_IDS.some((e) => links[a][e] > 0));
}

// ---------------------------------------------------------------- inputs
function normalizeElementScores(raw) {
  const out = {};
  for (const e of MAIN_ELEMENT_IDS) {
    const r = raw?.[e];
    const value = typeof r === 'number' ? r : r?.value;
    const type = typeof r === 'number' ? 'rate' : (r?.type ?? 'rate');
    const status = typeof r === 'object' && r !== null ? (r.status ?? 'ok') : 'ok';
    const ratio = Number.isFinite(value) && status === 'ok' && RATIO_TYPES.includes(type);
    out[e] = { value: Number.isFinite(value) ? value : null, type, ranked: ratio };
  }
  return out;
}
function normalizeActivityScores(raw) {
  const out = {};
  for (const [a, r] of Object.entries(raw ?? {})) { const v = typeof r === 'number' ? r : r?.value; if (Number.isFinite(v)) out[a] = Math.min(100, Math.max(0, v)); }
  return out;
}
const minutesOfEntry = (entry, fallback) => (typeof entry === 'object' && entry !== null && isNum(entry.minutes) ? entry.minutes : fallback);
const idOfEntry = (entry) => (typeof entry === 'string' ? entry : entry?.id);

/** The first day number rules: day 1 = the earliest history date (no history = day 1). */
export function dayIndexOf(history, date) {
  const past = (history ?? []).filter((h) => DATE_RE.test(h?.date ?? '') && h.date < date);
  if (past.length === 0) return 1;
  const first = past.reduce((m, h) => (h.date < m ? h.date : m), past[0].date);
  return daysBetween(first, date) + 1;
}

/**
 * Which scores the element ranks must be computed from (an EXCLUSIVE upper day): records dated before the returned day are used.
 * once -> frozen at the first allocation day; weekly -> same all week; daily -> every day. Returns { beforeDate } (null = use everything before today).
 */
export function scoresCutoff(policy, history, date, startupDays = 0) {
  const past = (history ?? []).filter((h) => DATE_RE.test(h?.date ?? '') && h.date < date);
  if (past.length === 0) return date;
  const first = past.reduce((m, h) => (h.date < m ? h.date : m), past[0].date);
  const idx = daysBetween(first, date); // 0-based
  if (policy === 'once') return addDaysToDate(first, Math.min(idx, startupDays));
  if (policy === 'weekly') return addDaysToDate(first, Math.floor(idx / 7) * 7);
  return date;
}

// ---------------------------------------------------------------- the algorithm
const l1 = (shares, target, elements) => elements.reduce((s, e) => s + Math.abs((shares[e] ?? 0) - (target[e] ?? 0)), 0);
const shareOf = (cum, elements) => {
  const total = elements.reduce((s, e) => s + cum[e], 0);
  return Object.fromEntries(elements.map((e) => [e, total > EPS ? cum[e] / total : 0]));
};
const round6 = (n) => Math.round(n * 1e6) / 1e6;

function rotationPick(pool, n, dayIndex, tiebreak) {
  const ordered = [...pool].sort((a, b) => tiebreak.indexOf(a) - tiebreak.indexOf(b));
  const count = Math.min(n, ordered.length);
  const start = (((dayIndex - 1) * count) % ordered.length + ordered.length) % ordered.length;
  return Array.from({ length: count }, (_, i) => ordered[(start + i) % ordered.length]);
}

export function allocateDay(settings, activityElementLinks, elementScores, activityScores, history, date, context = {}) {
  if (!DATE_RE.test(date ?? '')) throw new TypeError('date must be YYYY-MM-DD');
  const eff = resolveAllocationSettings(settings, context.defaults);
  const pool = [...(context.pool ?? ACTIVITY_IDS.filter((a) => activityElementLinks?.[a]))];
  const actScores = normalizeActivityScores(activityScores);
  const scores = normalizeElementScores(elementScores);
  const past = (history ?? []).filter((h) => DATE_RE.test(h?.date ?? '') && h.date < date);
  const dayIndex = dayIndexOf(history, date);
  const row = eff.daySchedule.find((r) => dayIndex >= r.fromDay && dayIndex <= r.toDay) ?? null;
  const count = isNum(row?.count) && row.count >= 1 ? Math.floor(row.count) : eff.activitiesPerDay;
  const minutesOf = (a) => (isNum(row?.minutes) ? row.minutes : eff.minutes(a));
  const base = {
    elementScores: Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, { value: scores[e].value === null ? null : round6(scores[e].value), type: scores[e].type, ranked: scores[e].ranked }])),
    ranks: {}, targetShares: {}, activityScores: actScores, algorithmVersion: ALLOCATION_VERSION, settingsVersion: context.settingsVersion ?? null, date, dayIndex, relaxed: [],
  };
  const finish = (ids, mode, reason, { gains = {}, ...extra } = {}) => ({
    activities: ids,
    snapshot: { ...base, ...extra, mode, reason, chosen: ids.map((id) => ({ id, minutes: minutesOf(id), gain: gains[id] ?? null })) },
  });
  if (pool.length === 0) return finish([], 'rotation', 'empty_pool');

  // 1. schedule row says what kind of day it is
  if (row?.mode === 'all') return finish([...pool].sort((a, b) => eff.tiebreak.indexOf(a) - eff.tiebreak.indexOf(b)), 'all', 'schedule');
  if (row?.mode === 'rotation') return finish(rotationPick(pool, count, dayIndex, eff.tiebreak), 'rotation', 'schedule');
  if (!row && dayIndex <= eff.startupDays) return finish(rotationPick(pool, count, dayIndex, eff.tiebreak), 'rotation', 'startup');

  // 2. allocation needs complete links and a score for every ranked element
  if (!linksComplete(activityElementLinks, pool)) return finish(rotationPick(pool, count, dayIndex, eff.tiebreak), 'rotation', 'links_incomplete');
  const elems = eff.rankedElements;
  if (elems.length === 0 || elems.some((e) => !scores[e].ranked)) return finish(rotationPick(pool, count, dayIndex, eff.tiebreak), 'rotation', 'scores_missing');

  // 3. ranks (1 = lowest score; equal scores keep the fixed element order) and target shares
  const order = [...elems].sort((a, b) => (scores[a].value - scores[b].value) || (MAIN_ELEMENT_IDS.indexOf(a) - MAIN_ELEMENT_IDS.indexOf(b)));
  const ranks = Object.fromEntries(order.map((e, i) => [e, i + 1]));
  const ratioSum = eff.rankRatios.reduce((s, r) => s + r, 0);
  if (!(ratioSum > 0)) return finish(rotationPick(pool, count, dayIndex, eff.tiebreak), 'rotation', 'ratios_zero');
  const target = Object.fromEntries(order.map((e, i) => [e, eff.rankRatios[i] / ratioSum]));

  // 4. exposure so far (minutes x link weight per element, over the whole history) and the greedy choice
  const exposureOf = (a, minutes) => Object.fromEntries(elems.map((e) => [e, minutes * (activityElementLinks[a]?.[e] ?? 0)]));
  const cum = Object.fromEntries(elems.map((e) => [e, 0]));
  for (const h of past) for (const entry of h.activities ?? []) {
    const a = idOfEntry(entry); if (!a || !activityElementLinks[a]) continue;
    const ex = exposureOf(a, minutesOfEntry(entry, eff.minutes(a)));
    for (const e of elems) cum[e] += ex[e];
  }
  const doneOn = (d) => new Set(past.filter((h) => h.date === d).flatMap((h) => (h.activities ?? []).map(idOfEntry)));
  const yesterday = doneOn(addDaysToDate(date, -1));
  const weekCount = (a) => past.filter((h) => daysBetween(h.date, date) >= 1 && daysBetween(h.date, date) <= 6).reduce((n, h) => n + (h.activities ?? []).filter((x) => idOfEntry(x) === a).length, 0);
  const capped = (a) => eff.weeklyCap !== null && weekCount(a) >= eff.weeklyCap;

  const chosen = []; const gains = {};
  const relaxed = new Set();
  while (chosen.length < Math.min(count, pool.length)) {
    const left = pool.filter((a) => !chosen.includes(a));
    const need = Math.min(count, pool.length) - chosen.length;
    // constraints: relax the soft one first (consecutive days), then the cap, only when there would not be enough candidates
    let cands = left.filter((a) => !(eff.avoidConsecutiveDays && yesterday.has(a)) && !capped(a));
    if (cands.length < need) { cands = left.filter((a) => !capped(a)); if (left.some((a) => yesterday.has(a) && eff.avoidConsecutiveDays)) relaxed.add('avoidConsecutiveDays'); }
    if (cands.length < need) { cands = left; relaxed.add('weeklyCap'); }
    const dNow = l1(shareOf(cum, elems), target, elems);
    let best = null;
    for (const a of cands) {
      const ex = exposureOf(a, minutesOf(a));
      const next = Object.fromEntries(elems.map((e) => [e, cum[e] + ex[e]]));
      const gain = dNow - l1(shareOf(next, elems), target, elems);
      const f = actScores[a] === undefined ? 1 : 1 + eff.lambda * (1 - actScores[a] / 100);
      const weighted = gain >= 0 ? gain * f : gain / f;
      const better = best === null || weighted > best.weighted + EPS || (Math.abs(weighted - best.weighted) <= EPS && eff.tiebreak.indexOf(a) < eff.tiebreak.indexOf(best.a));
      if (better) best = { a, weighted, gain, ex };
    }
    chosen.push(best.a); gains[best.a] = round6(best.gain);
    for (const e of elems) cum[e] += best.ex[e];
  }
  return finish(chosen, 'allocation', null, { ranks, targetShares: Object.fromEntries(Object.entries(target).map(([e, v]) => [e, round6(v)])), relaxed: [...relaxed], gains });
}
