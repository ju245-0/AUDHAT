// DEMO ONLY. Everything here is switched on by the demo build (vite --mode demo sets import.meta.env.VITE_AUDHAT_DEMO = '1'). In a normal build the flag is the
// literal '' so `demoNow` / `demoSchedule` return null and the rest is dead code.
import plan from '../config/demoPlan.json';

export const DEMO = import.meta.env.VITE_AUDHAT_DEMO === '1';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The demo day schedule (rows for allocateDay, mode 'fixed'); slot C is plan.slotC ([TBD]). */
export function buildDemoSchedule(p = plan) {
  const ids = { ...p.slots, C: p.slotC };
  return p.days.map((d) => ({ fromDay: d.day, toDay: d.day, mode: 'fixed', activities: d.slots.map((s) => ids[s]), totalMinutes: d.totalMinutes }));
}
export const demoSchedule = () => (DEMO ? buildDemoSchedule() : null);

/** A clock whose "today" is the date in the address (?demoDate=YYYY-MM-DD), keeping the real time of day. No such date = the real clock. Memory only (nothing stored). */
export function createDemoNow({ search = globalThis.location?.search ?? '', real = () => new Date() } = {}) {
  const want = new URLSearchParams(search).get('demoDate');
  if (!DATE_RE.test(want ?? '') || Number.isNaN(Date.parse(`${want}T00:00:00`))) return real;
  const [y, m, d] = want.split('-').map(Number);
  return () => { const t = real(); return new Date(y, m - 1, d, t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds()); };
}
export const demoNow = () => (DEMO ? createDemoNow() : null);
