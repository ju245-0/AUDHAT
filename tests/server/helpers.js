// Test harness: an in-memory database, a controllable clock and a tiny cookie-aware client around app.inject().
import { buildApp, CSRF_HEADER, COOKIE } from '../../server/app.js';
import { openDb } from '../../server/db.js';

const safeJson = (t) => { try { return JSON.parse(t); } catch { return t; } };
export const PW = 'correct-horse-1';
export function makeServer({ ipLimit = { max: 1000, windowMs: 600000 }, env = {}, dbPath = ':memory:' } = {}) {
  const clock = { t: Date.parse('2026-12-03T09:00:00.000Z') };
  const db = openDb(dbPath);
  const { app, svc, routeTable } = buildApp({ db, now: () => new Date(clock.t), ipLimit, env: { NODE_ENV: 'test', ...env } });
  const advance = (ms) => { clock.t += ms; };
  const client = (ip = '10.0.0.1') => {
    let cookie = null;
    const call = async (method, url, payload, { csrf = true, headers = {}, raw = false } = {}) => {
      const res = await app.inject({ method, url, payload: payload === undefined ? undefined : payload, remoteAddress: ip, headers: { ...(csrf ? { [CSRF_HEADER]: '1' } : {}), ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}), ...headers } });
      const set = res.cookies.find((c) => c.name === COOKIE);
      if (set) cookie = set.value || null;
      return raw ? res : { status: res.statusCode, body: res.body ? safeJson(res.body) : null, headers: res.headers, res };
    };
    return { call, get: (u, o) => call('GET', u, undefined, o), post: (u, p, o) => call('POST', u, p ?? {}, o), put: (u, p, o) => call('PUT', u, p, o), del: (u, p, o) => call('DELETE', u, p, o), get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
  };
  const admin = async (loginId = 'root.admin', password = PW) => { svc.createAdmin({ loginId, password }); const c = client(); await c.post('/auth/login', { loginId, password }); return c; };
  /** create + activate an account through the real endpoints; returns { code, c (logged-in client), loginId, password } */
  const account = async (creator, roles, loginId, { password = PW, subject = false, ownerDesignerCode } = {}) => {
    const r = subject ? await creator.post('/subjects', ownerDesignerCode ? { ownerDesignerCode } : {}) : await creator.post('/users', { roles });
    if (r.status !== 201) throw new Error(`create failed ${r.status} ${JSON.stringify(r.body)}`);
    const c = client();
    const a = await c.post('/auth/activate', { code: r.body.activationCode, loginId, password, ...(subject ? { name: '가상참가자', birthDate: '2000-01-01' } : {}) });
    if (a.status !== 200) throw new Error(`activate failed ${a.status} ${JSON.stringify(a.body)}`);
    const l = await c.post('/auth/login', { loginId, password });
    if (l.status !== 200) throw new Error(`login failed ${l.status}`);
    return { code: r.body.code, c, loginId: a.body.loginId, password, activationCode: r.body.activationCode };
  };
  return { app, svc, routeTable, db, clock, advance, client, admin, account, close: () => app.close() };
}
export const rec = (id, over = {}) => ({ id, userId: 'ignored', activityId: 'song_word', sessionId: `sess-${id}`, kind: 'session', recordedAt: '2026-12-03T00:30:00.000Z', mode: 'regular', data: { units: [{ id: 'a', tags: ['HIT'], measures: { rt_ms: 500 }, attrs: {} }, { id: 'b', tags: ['OMI'], measures: {}, attrs: {} }] }, ...over });
export const SETTINGS = (n = 10) => ({ schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '', activityScoreWeights: { song_word: { correct: n, errors: { OMI: 2, LAT: 1 } } }, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {} });
