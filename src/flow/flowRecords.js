// The record of one day-session ("flow record") and the home / my-records summaries. Raw only: no scores.
// A flow record is stored through the storage interface (record.kind = 'flow', activityId = 'daily_flow') and is saved again (same id)
// whenever it changes, so a closed tab leaves a record that still says 'in_progress'; recoverAbandoned() turns those into 'interrupted'
// the next time the participant comes back (legacy flow_repo.recover_abandoned).
//
// data = { status: 'in_progress' | 'completed' | 'aborted' | 'interrupted' | 'failed',
//          startedAt, endedAt, mode, day: 'YYYY-MM-DD',
//          plan: [{ order, activityId, name, plannedBlocks, plannedItemsPerBlock, status: 'pending' | 'completed' | 'aborted' | 'not_run', sessionId, participation }],
//          preference: { todays: [...], chosen } | null,        regular mode only
//          allocation?: { snapshot of the personalization allocation (src/designer/allocation.js) }   only when the allocation chose today's activities (older records do not have it)
//          dailyEvaluation: { text, answeredAt } | null,         the participant's own free text, raw
//          resultsViewedAt: string | null }
export const FLOW_KIND = 'flow';
export const FLOW_ACTIVITY_ID = 'daily_flow';

/** Local calendar day as YYYY-MM-DD (the participant's own day, not UTC). */
export const dayOf = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function newFlowRecord({ id, userId, mode, now = new Date(), plan, preference = null }) {
  const { allocation = null, ...pref } = preference ?? {};
  return {
    id, userId, activityId: FLOW_ACTIVITY_ID, sessionId: id, kind: FLOW_KIND, recordedAt: now.toISOString(), mode,
    data: {
      status: 'in_progress', startedAt: now.toISOString(), heartbeatAt: now.toISOString(), endedAt: null, mode, day: dayOf(now),
      plan: plan.map((p, i) => ({ order: i + 1, status: 'pending', sessionId: null, participation: null, ...p })),
      preference: preference === null ? null : pref, ...(allocation ? { allocation } : {}), dailyEvaluation: null, resultsViewedAt: null,
    },
  };
}

/** Why a day or session was cut off when nobody closed it properly: the page was closed or crashed (the app cannot tell which). */
export const INTERRUPTED_REASON = 'tab_closed_or_crashed';

/**
 * Mark day-sessions of this user that are still 'in_progress' (and are not the one running now) as 'interrupted' with a reason, and do the same
 * for session checkpoints (data.status 'in_progress', saved while an activity ran). A recovered session keeps every trial that was saved
 * (partial: true); its plan row becomes 'aborted' and points at it. `isLive(dayRecord)` (src/flow/dayLiveness.js) protects a day that is still running in another tab.
 * Returns how many day records and session records were recovered.
 */
export async function recoverAbandoned(storage, userId, mode, { exceptId = null, now = new Date(), isLive = null } = {}) {
  const at = now.toISOString();
  const rows = await storage.getRecords({ userId, mode, kind: FLOW_KIND });
  const cut = new Map(); // dayId -> [{ order, sessionId }]
  let n = 0;
  for (const s of await storage.getRecords({ userId, mode, kind: 'session' })) {
    if (s.data?.status !== 'in_progress') continue;
    const dayId = s.data.flow?.dailySessionId ?? null;
    if (exceptId !== null && dayId === exceptId) continue;
    if (isLive && dayId && rows.some((r) => r.id === dayId && r.data.status === 'in_progress' && isLive(r))) continue; // its day is alive in another tab
    await storage.saveRecord({ ...s, partial: true, data: { ...s.data, status: 'interrupted', endedAt: at, interruptedReason: INTERRUPTED_REASON, recovered: true } });
    if (dayId) cut.set(dayId, [...(cut.get(dayId) ?? []), { order: s.data.flow.order, sessionId: s.sessionId }]);
    n += 1;
  }
  for (const r of rows) {
    if (r.id === exceptId || r.data.status !== 'in_progress') continue;
    if (isLive?.(r)) continue; // alive in another tab (fresh heartbeat or the lock is held): never touched
    const links = cut.get(r.id) ?? [];
    const plan = r.data.plan.map((p) => { const l = links.find((x) => x.order === p.order); if (l) return { ...p, status: 'aborted', sessionId: l.sessionId }; return p.status === 'pending' ? { ...p, status: 'not_run' } : p; });
    await storage.saveRecord({ ...r, data: { ...r.data, status: 'interrupted', endedAt: at, interruptedReason: INTERRUPTED_REASON, plan } });
    n += 1;
  }
  return n;
}

/**
 * Which of the three states the 오늘의 활동 screen is in (PURE; `day` = the participant's local day, YYYY-MM-DD):
 *   { state: 'done' }                       a day record of that day is 'completed' (same rule as the 결과 tab gate)
 *   { state: 'resume', record, next }       the NEWEST day record of that day was cut off by a closed / crashed tab (interruptedReason), at least one
 *                                           activity of it was completed or cut off midway, and `next` = the first plan row still to do
 *   { state: 'normal' }                     anything else (nothing started, a deliberate 처음으로/중단 = no interruptedReason, nothing left)
 * An interrupted activity is never counted as completed; a failed activity counts as tried (it is not run again).
 */
export function todayState(flowRecords, day) {
  const mine = flowRecords.filter((r) => r.kind === FLOW_KIND && r.data?.day === day);
  if (mine.some((r) => r.data.status === 'completed')) return { state: 'done' };
  const last = [...mine].sort((a, b) => (a.data.startedAt < b.data.startedAt ? 1 : -1))[0];
  if (last?.data.status !== 'interrupted' || last.data.interruptedReason !== INTERRUPTED_REASON) return { state: 'normal' };
  const plan = last.data.plan ?? [];
  const next = plan.find((p) => p.status !== 'completed' && p.status !== 'failed');
  const progressed = plan.some((p) => p.status === 'completed' || p.status === 'aborted');
  return next && progressed ? { state: 'resume', record: last, next } : { state: 'normal' };
}

const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d); };

/**
 * What the home screen shows, from the flow records of one participant (regular mode).
 * A day "participated" when at least one activity of a flow record of that day was completed. ASSUMPTION: the streak counts back from
 * today (or from yesterday when today has nothing yet); `week` = this calendar week, Monday to Sunday (the home screen names the days); the legacy rule lives in core/daily and was not copied.
 */
export function homeSummary(flowRecords, today = dayOf()) {
  const completedByDay = new Map();
  for (const r of flowRecords) {
    const n = r.data.plan.filter((p) => p.status === 'completed').length;
    if (n > 0) completedByDay.set(r.data.day, (completedByDay.get(r.data.day) ?? 0) + n);
  }
  const participated = (day) => completedByDay.has(day);
  let streak = 0;
  for (let day = participated(today) ? today : addDays(today, -1); participated(day); day = addDays(day, -1)) streak += 1;
  const sinceMonday = (new Date(`${today}T12:00:00`).getDay() + 6) % 7; // Monday = 0 ... Sunday = 6
  const week = Array.from({ length: 7 }, (_, i) => { const day = addDays(today, i - sinceMonday); return { day, participated: participated(day) }; }); // this calendar week, Monday to Sunday
  return { todayCompleted: completedByDay.get(today) ?? 0, streak, week };
}

/** The "내 기록" list: one row per day-session, newest first (no scores). */
export function recordsList(flowRecords) {
  return flowRecords
    .map((r) => ({ day: r.data.day, status: r.data.status, completed: r.data.plan.filter((p) => p.status === 'completed').length, id: r.id, startedAt: r.data.startedAt }))
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}
