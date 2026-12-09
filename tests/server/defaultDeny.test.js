// Roles plan step 1: DEFAULT DENY. Every route is public on purpose or lists its roles; a wrong role gets 403 (a guest 401) BEFORE the body is looked at.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { SETTINGS } from './helpers.js';

const ALL = ['admin', 'designer', 'counselor', 'subject'];
/** The whole role x endpoint table of the server, written out. A new or changed route fails this test until the table (and docs/server-api.md) is updated on purpose. */
const EXPECTED = {
  'GET /healthz': 'public', 'POST /auth/login': 'public', 'POST /auth/activate': 'public', 'POST /auth/reset': 'public',
  'POST /auth/logout': ALL, 'GET /me': ALL,
  'POST /users': ['admin'], 'GET /users': ['admin'], 'POST /users/:code/disable': ['admin'], 'POST /users/:code/reset-code': ['admin'], 'POST /users/:code/enable': ['admin'], 'POST /users/:code/roles': ['admin'],
  'PUT /subjects/:code/disclosure': ['admin', 'designer'],
  'POST /links/counselor-subject': ['admin'], 'DELETE /links/counselor-subject': ['admin'],
  'GET /settings/system/versions': ['admin'], 'POST /settings/system/versions': ['admin'], 'GET /settings/system/versions/:v': ['admin'], 'POST /settings/system/versions/:v/activate': ['admin'],
  'GET /settings/versions': ['designer'], 'POST /settings/versions': ['designer'], 'GET /settings/versions/:v': ['designer'], 'POST /settings/versions/:v/activate': ['designer'],
  'GET /settings/resolved': ['admin', 'designer'],
  'POST /subjects': ['admin'], 'POST /subjects/:code/reset-code': ['admin'], 'PUT /subjects/:code/designer': ['admin'],
  'POST /subjects/:code/counselors': ['admin'], 'DELETE /subjects/:code/counselors': ['admin'], 'GET /subjects/:code/counselors': ['admin'],
  'GET /subjects': ['admin', 'designer', 'counselor'], 'GET /subjects/:code/records': ['admin', 'designer', 'counselor'], 'GET /subjects/:code/raw-records': ['admin', 'designer', 'counselor'],
  'GET /subjects/:code/settings': ['admin', 'designer', 'counselor'], 'GET /subjects/:code/notes': ['admin', 'designer', 'counselor'],
  'GET /subjects/:code/profile': ['admin', 'counselor'], 'PUT /subjects/:code/profile': ['admin'], 'GET /subjects/:code/plan/versions': ['admin', 'designer'], 'POST /subjects/:code/plan/versions': ['designer'], 'GET /subjects/:code/plan/versions/:v': ['admin', 'designer'], 'POST /subjects/:code/plan/versions/:v/activate': ['designer'], 'GET /subjects/:code/plan': ['admin', 'designer'], 'GET /my/plan': ['subject'],
  'GET /subjects/:code/consultations': ['admin', 'counselor'], 'POST /subjects/:code/consultations': ['counselor'],
  'POST /subjects/:code/notes': ['counselor'], 'POST /notes/:id/correct': ['counselor'],
  'POST /records': ['subject', 'admin', 'designer'], 'GET /my/records': ['subject'], 'GET /my/settings': ['subject'],
};

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });

const routes = () => w.s.routeTable.filter((r) => r.method !== 'HEAD' && r.method !== 'OPTIONS');
const fill = (url) => url.replace(':code', w.S1.code).replace(':v', '1').replace(':id', '1');

describe('route table', () => {
  it('every route is public on purpose or lists its roles, and the list is exactly the expected table', () => {
    const got = Object.fromEntries(routes().map((r) => [`${r.method} ${r.url}`, r.public ? 'public' : r.roles]));
    expect(routes().filter((r) => !r.public && !r.roles)).toEqual([]);
    expect(got).toEqual(EXPECTED);
  });
  it('the public routes are only login, activate, reset and the health check', () => {
    expect(routes().filter((r) => r.public).map((r) => `${r.method} ${r.url}`).sort()).toEqual(['GET /healthz', 'POST /auth/activate', 'POST /auth/login', 'POST /auth/reset']);
  });
});

describe('a role that is not on the list gets 403 (a guest 401), with no body at all', () => {
  const clients = () => ({ admin: w.A.c, designer: w.D1.c, counselor: w.C1.c, subject: w.S1.c });
  it('each route, each single-role account', async () => {
    const bad = [];
    for (const r of routes().filter((x) => !x.public)) {
      for (const [role, c] of Object.entries(clients())) {
        if (r.roles.includes(role)) continue;
        const res = await c.call(r.method, fill(r.url), undefined); // no body on purpose: the role check must come first (before validation)
        if (res.status !== 403 || res.body?.error !== 'forbidden') bad.push(`${r.method} ${r.url} as ${role}: ${res.status}`);
      }
      const guest = await w.anon.c.call(r.method, fill(r.url), undefined);
      if (guest.status !== 401) bad.push(`${r.method} ${r.url} as guest: ${guest.status}`);
    }
    expect(bad).toEqual([]);
  });
  it('a two-role account (designer + counselor) gets the union, never the admin routes', async () => {
    const bad = [];
    for (const r of routes().filter((x) => !x.public)) {
      if (r.roles.includes('designer') || r.roles.includes('counselor')) continue; // allowed by the union: not called here (it would change state)
      const res = await w.M.c.call(r.method, fill(r.url), undefined);
      if (res.status !== 403 || res.body?.error !== 'forbidden') bad.push(`${r.method} ${r.url}: ${res.status}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('the settings document (weights, connection map) does not leave through routes a participant, counselor or guest can reach', () => {
  it('GET /settings/resolved: 403 for subject and counselor, 401 for a guest, nothing of the document in the body', async () => {
    const created = await w.A.c.post('/settings/system/versions', { document: SETTINGS(77), note: 'leak probe' });
    await w.A.c.post(`/settings/system/versions/${created.body.version}/activate`);
    for (const [who, status] of [['S1', 403], ['S2', 403], ['C1', 403], ['C2', 403], ['anon', 401]]) {
      const r = await w[who].c.get('/settings/resolved');
      expect(r.status, who).toBe(status);
      expect(JSON.stringify(r.body), who).not.toMatch(/activityScoreWeights|calcValueMaps|activityElementLinks|\b77\b/);
    }
    for (const who of ['A', 'D1', 'D2', 'M']) expect((await w[who].c.get('/settings/resolved')).status, who).toBe(200);
  });
  it('a participant still gets what the app needs to run: /my/settings (the one document of that participant)', async () => {
    const r = await w.S1.c.get('/my/settings');
    expect(r.status).toBe(200);
    expect(r.body.document).toBeTruthy();
    expect((await w.S1.c.get('/my/records')).status).toBe(200);
  });
});
