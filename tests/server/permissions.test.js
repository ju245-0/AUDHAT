// Permission matrix: every role against every endpoint (allowed and forbidden), plus scope rules (cross-designer, cross-counselor, unlinked, multi-role).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { rec } from './helpers.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const who = (...names) => names.map((n) => w[n]);
const call = (actor, method, url, body) => actor.c.call(method, url, body);
const expectStatus = async (names, method, url, body, status, label = '') => {
  for (const n of names) { const r = await call(w[n], method, typeof url === 'function' ? url(w) : url, typeof body === 'function' ? body(w) : body); expect(r.status, `${label} ${method} ${typeof url === 'function' ? url(w) : url} as ${n}`).toBe(status); }
};
const ALL = ['A', 'D1', 'D2', 'C1', 'C2', 'M', 'S1', 'S2', 'S3', 'anon'];
const except = (...names) => ALL.filter((n) => !names.includes(n));

describe('anonymous', () => {
  it('every protected endpoint answers 401', async () => {
    const routes = [['GET', '/me'], ['GET', '/users'], ['GET', '/subjects'], ['GET', '/my/results'], ['GET', '/settings/versions'], ['GET', '/settings/system/versions'], ['POST', '/records', { record: {} }], ['POST', '/subjects', {}], ['POST', '/users', { roles: ['counselor'] }]];
    for (const [m, u, b] of routes) expect((await call(w.anon, m, u, b)).status, u).toBe(401);
  });
});

describe('admin-only endpoints', () => {
  it('POST /users, GET /users', async () => {
    await expectStatus(except('A', 'anon'), 'POST', '/users', { roles: ['counselor'] }, 403);
    await expectStatus(except('A', 'anon'), 'GET', '/users', undefined, 403);
    expect((await call(w.A, 'POST', '/users', { roles: ['counselor'] })).status).toBe(201);
    const list = await call(w.A, 'GET', '/users');
    expect(list.status).toBe(200); expect(list.body.users.find((u) => u.code === w.D1.code).loginId).toBe('designer.one');
  });
  it('disable / reset-code / roles', async () => {
    const spare = await call(w.A, 'POST', '/users', { roles: ['counselor'] });
    await expectStatus(except('A', 'anon'), 'POST', `/users/${spare.body.code}/disable`, {}, 403);
    await expectStatus(except('A', 'anon'), 'POST', `/users/${spare.body.code}/reset-code`, {}, 403);
    await expectStatus(except('A', 'anon'), 'POST', `/users/${spare.body.code}/roles`, { role: 'designer' }, 403);
    expect((await call(w.A, 'POST', `/users/${spare.body.code}/reset-code`, {})).status).toBe(200);
    expect((await call(w.A, 'POST', `/users/${spare.body.code}/disable`, {})).status).toBe(200);
  });
  it('links (admin) and SYSTEM settings', async () => {
    const b = (x) => ({ counselorCode: x.C2.code, subjectCode: x.S1.code });
    await expectStatus(except('A', 'anon'), 'POST', '/links/counselor-subject', b, 403);
    await expectStatus(except('A', 'anon'), 'DELETE', '/links/counselor-subject', b, 403);
    expect((await call(w.A, 'POST', '/links/counselor-subject', b(w))).status).toBe(201);
    expect((await call(w.C2, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(200);
    expect((await call(w.A, 'DELETE', '/links/counselor-subject', b(w))).status).toBe(200);
    expect((await call(w.C2, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(403);
    await expectStatus(except('A', 'anon'), 'GET', '/settings/system/versions', undefined, 403);
    await expectStatus(except('A', 'anon'), 'POST', '/settings/system/versions', { document: { schemaVersion: 1 } }, 403);
    await expectStatus(except('A', 'anon'), 'POST', '/settings/system/versions/1/activate', {}, 403);
    expect((await call(w.A, 'GET', '/settings/system/versions')).status).toBe(200);
  });
});

describe('designer endpoints', () => {
  it('own settings versions: designers only (admin without the designer role is refused)', async () => {
    await expectStatus(except('D1', 'D2', 'M', 'anon'), 'GET', '/settings/versions', undefined, 403);
    await expectStatus(except('D1', 'D2', 'M', 'anon'), 'POST', '/settings/versions', { document: { schemaVersion: 1 } }, 403);
    await expectStatus(['D1', 'D2', 'M'], 'GET', '/settings/versions', undefined, 200);
  });
  it('create subjects: admin and designers only', async () => {
    await expectStatus(['C1', 'C2', 'S1', 'S2', 'S3'], 'POST', '/subjects', {}, 403);
    await expectStatus(['A', 'D1', 'D2', 'M'], 'POST', '/subjects', {}, 201);
    const owned = await call(w.D1, 'POST', '/subjects', {});
    expect(w.s.svc.userByCode(owned.body.code).ownerDesignerId).toBe(w.s.svc.userByCode(w.D1.code).id);
    expect((await call(w.D1, 'POST', '/subjects', { ownerDesignerCode: w.D2.code })).status).toBe(201); // a designer cannot hand a subject to someone else:
    expect(w.s.svc.userByCode((await call(w.D1, 'POST', '/subjects', { ownerDesignerCode: w.D2.code })).body.code).ownerDesignerId).toBe(w.s.svc.userByCode(w.D1.code).id);
  });
  it('own subjects only: reset-code, disclosure, counselor links (cross-designer and multi-role scope)', async () => {
    for (const [url, method, body] of [[`/subjects/${w.S1.code}/reset-code`, 'POST', {}], [`/subjects/${w.S1.code}/disclosure`, 'PUT', { resultDisclosure: false }], [`/subjects/${w.S1.code}/counselors`, 'POST', { counselorCode: w.C1.code }]]) {
      await expectStatus(['A', 'D1'], method, url, body, method === 'POST' && url.endsWith('counselors') ? 201 : 200, 'owner/admin');
      await expectStatus(except('A', 'D1', 'anon'), method, url, body, 403, 'others');
    }
    // M owns S3 only; M's counselor link to S2 never lets M manage S2
    await expectStatus(['M'], 'PUT', `/subjects/${w.S2.code}/disclosure`, { resultDisclosure: true }, 403);
    await expectStatus(['M'], 'PUT', `/subjects/${w.S3.code}/disclosure`, { resultDisclosure: false }, 200);
    await expectStatus(['D1'], 'DELETE', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code }, 200);
    await expectStatus(['D1'], 'POST', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code }, 201); // restore
    await expectStatus(['D1'], 'POST', `/subjects/${w.S2.code}/counselors`, { counselorCode: w.C1.code }, 403);
    await expectStatus(['D1'], 'POST', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.D2.code }, 422); // not a counselor
  });
  it('a designer cannot reset or read through another designer (unknown and forbidden look the same)', async () => {
    const forbidden = await call(w.D2, 'GET', `/subjects/${w.S1.code}/records`);
    const unknown = await call(w.D2, 'GET', '/subjects/S-9999/records');
    expect(forbidden.status).toBe(403); expect(unknown.status).toBe(403); expect(forbidden.body).toEqual(unknown.body);
  });
});

describe('reading subjects', () => {
  it('GET /subjects lists exactly the subjects in each role scope', async () => {
    const codes = async (n) => (await call(w[n], 'GET', '/subjects')).body.subjects.map((x) => x.code).filter((c) => [w.S1.code, w.S2.code, w.S3.code].includes(c)).sort();
    expect(await codes('D1')).toEqual([w.S1.code]); expect(await codes('D2')).toEqual([w.S2.code]);
    expect(await codes('C1')).toEqual([w.S1.code]); expect(await codes('C2')).toEqual([]);
    expect(await codes('M')).toEqual([w.S2.code, w.S3.code].sort()); // own subject (designer scope) + linked subject (counselor scope)
    expect(await codes('A')).toEqual([w.S1.code, w.S2.code, w.S3.code].sort());
    await expectStatus(['S1', 'S2', 'S3'], 'GET', '/subjects', undefined, 403);
  });
  it('GET /subjects/:code/records', async () => {
    await expectStatus(['A', 'D1', 'C1'], 'GET', `/subjects/${w.S1.code}/records`, undefined, 200);
    await expectStatus(['D2', 'C2', 'M', 'S1', 'S2', 'S3'], 'GET', `/subjects/${w.S1.code}/records`, undefined, 403); // incl. a subject reading ANOTHER subject (and S1 reading itself here: not a staff route)
    await expectStatus(['A', 'D2', 'M'], 'GET', `/subjects/${w.S2.code}/records`, undefined, 200); // M as linked counselor
    await expectStatus(['D1', 'C1', 'C2'], 'GET', `/subjects/${w.S2.code}/records`, undefined, 403);
    await expectStatus(['A', 'M'], 'GET', `/subjects/${w.S3.code}/records`, undefined, 200);
    await expectStatus(['D1', 'D2', 'C1', 'C2'], 'GET', `/subjects/${w.S3.code}/records`, undefined, 403);
  });
  it('an unlinked counselor loses access at once; relinking restores it (history kept)', async () => {
    expect((await call(w.D1, 'DELETE', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code })).status).toBe(200);
    expect((await call(w.C1, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(403);
    expect((await call(w.C1, 'POST', `/subjects/${w.S1.code}/notes`, { text: 'x' })).status).toBe(403);
    expect((await call(w.D1, 'POST', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code })).status).toBe(201);
    expect((await call(w.C1, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(200);
    expect(w.s.db.prepare('SELECT COUNT(*) AS n FROM counselor_subjects WHERE unlinkedAt IS NOT NULL').get().n).toBeGreaterThan(0);
  });
});

describe('notes', () => {
  it('only a linked counselor adds notes; others are refused; reading is limited too', async () => {
    await expectStatus(['C1'], 'POST', `/subjects/${w.S1.code}/notes`, { text: 'first note' }, 201);
    await expectStatus(['A', 'D1', 'D2', 'C2', 'M', 'S1', 'S2'], 'POST', `/subjects/${w.S1.code}/notes`, { text: 'nope' }, 403);
    await expectStatus(['M'], 'POST', `/subjects/${w.S2.code}/notes`, { text: 'linked counselor role works for S2' }, 201);
    await expectStatus(['M'], 'POST', `/subjects/${w.S3.code}/notes`, { text: 'own subject but no counselor link' }, 403);
    await expectStatus(['A', 'C1'], 'GET', `/subjects/${w.S1.code}/notes`, undefined, 200);
    await expectStatus(['D1', 'D2', 'C2', 'M', 'S1'], 'GET', `/subjects/${w.S1.code}/notes`, undefined, 403);
  });
});

describe('subject endpoints', () => {
  it('POST /records: only accounts with the subject role upload regular records; staff cannot', async () => {
    await expectStatus(['S1'], 'POST', '/records', { record: rec('perm-1') }, 201);
    await expectStatus(['A', 'D1', 'C1', 'M'], 'POST', '/records', { record: rec('perm-2') }, 403);
  });
  it('test / demo / check modes: logged-in designer or admin only', async () => {
    for (const mode of ['test', 'demo', 'check']) {
      await expectStatus(['D1', 'D2', 'M', 'A'], 'POST', '/records', { record: rec(`m-${mode}`, { mode }) }, 201, mode);
      await expectStatus(['S1', 'S2', 'C1', 'C2'], 'POST', '/records', { record: rec(`m2-${mode}`, { mode }) }, 403, mode);
      await expectStatus(['anon'], 'POST', '/records', { record: rec(`m3-${mode}`, { mode }) }, 401, mode);
    }
  });
  it('no 8888 / 9999 anywhere in the server permission model', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    for (const f of readdirSync('server', { recursive: true }).filter((x) => String(x).endsWith('.js'))) expect(readFileSync(`server/${f}`, 'utf8'), f).not.toMatch(/\b(8888|9999)\b/);
  });
  it('/my/results is for subjects only', async () => {
    await expectStatus(['A', 'D1', 'C1', 'M'], 'GET', '/my/results', undefined, 403);
  });
});
