// Which area a logged-in person starts in. PURE.
export const AREAS = Object.freeze({ activities: '활동 하기', designer: '설계자', admin: '관리자', counselor: '상담가' });
const ORDER = ['activities', 'designer', 'admin', 'counselor'];

/** The areas the roles allow (a subject = activities; designer; admin; counselor). */
export function areasOf(roles = []) {
  const set = new Set();
  if (roles.includes('subject')) set.add('activities');
  if (roles.includes('designer')) set.add('designer');
  if (roles.includes('admin')) set.add('admin');
  if (roles.includes('counselor')) set.add('counselor');
  return ORDER.filter((a) => set.has(a));
}

/** { kind: 'none' } | { kind: 'area', area } | { kind: 'chooser', areas } */
export function routeFor(user) {
  const areas = areasOf(user?.roles ?? []);
  if (areas.length === 0) return { kind: 'none' };
  return areas.length === 1 ? { kind: 'area', area: areas[0] } : { kind: 'chooser', areas };
}
