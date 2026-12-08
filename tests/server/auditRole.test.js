// Roles plan step 4: the audit log records WHICH role the actor acted as (chosen by the server), the column is added without touching old rows,
// and a two-role account gets the role that actually gave it access.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, openDb } from '../../server/db.js';
import { buildWorld } from './world.js';
import { PW, SETTINGS, makeServer } from './helpers.js';

const rows = (w, where = '1=1', ...p) => w.s.db.prepare(`SELECT actor, action, target, role FROM audit_log WHERE ${where} ORDER BY id`).all(...p);
const last = (w, action) => rows(w, 'action = ?', action).at(-1);

describe('audit_log.role on a database made before the column existed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audhat-auditrole-'));
  const path = join(dir, 'old.sqlite');
  afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  let oldRows;

  it('the old shape has no role column; opening it adds the column once, keeps every row (role NULL) and the append-only triggers', async () => {
    const s = makeServer({ dbPath: path });
    const admin = await s.admin('old.admin');
    await admin.post('/users', { roles: ['counselor'] });
    await s.close(); s.db.close();
    // make the file look like the version before this change: audit_log without `role`, and the migration not yet recorded
    const raw = new DatabaseSync(path);
    oldRows = raw.prepare('SELECT id, actor, action, target, at FROM audit_log ORDER BY id').all();
    raw.exec('DROP TABLE audit_log');
    raw.exec(`CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, at TEXT NOT NULL);
      CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log rows are immutable'); END;
      CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log rows are immutable'); END;`);
    const ins = raw.prepare('INSERT INTO audit_log(id, actor, action, target, at) VALUES (?,?,?,?,?)');
    for (const r of oldRows) ins.run(r.id, r.actor, r.action, r.target, r.at);
    raw.prepare("DELETE FROM schema_migrations WHERE id = '2026-12-audit-log-role'").run();
    expect(raw.prepare('PRAGMA table_info(audit_log)').all().map((c) => c.name)).not.toContain('role');
    raw.close();
    expect(oldRows.length).toBeGreaterThan(2);

    const db = openDb(path);
    expect(db.prepare('PRAGMA table_info(audit_log)').all().map((c) => c.name)).toContain('role');
    expect(db.prepare('SELECT id, actor, action, target, at, role FROM audit_log ORDER BY id').all()).toEqual(oldRows.map((r) => ({ ...r, role: null })));
    expect(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = '2026-12-audit-log-role'").get().n).toBe(1);
    expect(() => db.prepare("UPDATE audit_log SET role = 'admin'").run()).toThrow(/immutable/);
    expect(() => db.prepare('DELETE FROM audit_log').run()).toThrow(/immutable/);
    db.close();
    const again = openDb(path); // a second open changes nothing
    expect(again.prepare('SELECT id FROM schema_migrations').all().map((m) => m.id)).toEqual(expect.arrayContaining(MIGRATIONS.map((m) => m.id)));
    again.close();
  }, 60000);

  it('new entries on that database carry a role while old ones stay NULL', async () => {
    const s = makeServer({ dbPath: path });
    const admin = s.client('10.0.0.5');
    expect((await admin.post('/auth/login', { loginId: 'old.admin', password: PW })).status).toBe(200);
    expect((await admin.post('/users', { roles: ['designer'] })).status).toBe(201);
    const all = s.db.prepare('SELECT id, action, role FROM audit_log ORDER BY id').all();
    expect(all.filter((r) => r.id <= oldRows.at(-1).id).every((r) => r.role === null)).toBe(true);
    expect(all.at(-1)).toMatchObject({ action: 'account.create', role: 'admin' });
    await s.close();
  });
});

describe('which role is written', () => {
  let w;
  beforeAll(async () => { w = await buildWorld(); }, 60000);
  afterAll(async () => { await w?.s.close(); });

  it('account and link management, reset codes, SYSTEM settings = admin', async () => {
    await w.A.c.post('/users', { roles: ['counselor'] });
    expect(last(w, 'account.create').role).toBe('admin');
    const spare = (await w.A.c.post('/users', { roles: ['counselor'] })).body.code;
    await w.A.c.post(`/users/${spare}/reset-code`);
    expect(last(w, 'account.activation-code')).toMatchObject({ actor: w.A.code, role: 'admin' }); // never activated: an activation code
    await w.A.c.post(`/links/counselor-subject`, { counselorCode: w.C2.code, subjectCode: w.S1.code });
    expect(last(w, 'link.add').role).toBe('admin');
    const v = await w.A.c.post('/settings/system/versions', { document: SETTINGS(5), note: 'sys' });
    expect(last(w, 'settings.create').role).toBe('admin');
    await w.A.c.post(`/settings/system/versions/${v.body.version}/activate`);
    expect(last(w, 'settings.activate').role).toBe('admin');
    await w.A.c.post(`/users/${spare}/disable`);
    expect(last(w, 'account.disable').role).toBe('admin');
  });
  it('designer settings and disclosure = designer (admin disclosure = admin); counselor notes = counselor', async () => {
    const v = await w.D1.c.post('/settings/versions', { document: SETTINGS(6), note: 'mine' });
    expect(last(w, 'settings.create')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.D1.c.post(`/settings/versions/${v.body.version}/activate`);
    expect(last(w, 'settings.activate').role).toBe('designer');
    await w.D1.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: true });
    expect(last(w, 'disclosure.on')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.A.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: false });
    expect(last(w, 'disclosure.off')).toMatchObject({ actor: w.A.code, role: 'admin' });
    await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { text: 'role check' });
    expect(last(w, 'note.add')).toMatchObject({ actor: w.C1.code, role: 'counselor' });
  });
  it('reads: the role that gave the access (admin, designer owner, linked counselor)', async () => {
    await w.A.c.get(`/subjects/${w.S1.code}/records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.A.code, role: 'admin' });
    await w.D1.c.get(`/subjects/${w.S1.code}/records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.C1.c.get(`/subjects/${w.S1.code}/raw-records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.C1.code, role: 'counselor' });
    await w.C1.c.get(`/subjects/${w.S1.code}/settings`); expect(last(w, 'settings.read')).toMatchObject({ role: 'counselor' });
    await w.D1.c.get(`/subjects/${w.S1.code}/notes`); expect(last(w, 'notes.read')).toMatchObject({ actor: w.D1.code, role: 'designer' });
  });
  it('a designer + counselor account: S3 (its own subject) is read as designer, S2 (linked) as counselor, and as designer when both apply', async () => {
    await w.M.c.get(`/subjects/${w.S3.code}/records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.M.code, target: w.S3.code, role: 'designer' });
    await w.M.c.get(`/subjects/${w.S2.code}/raw-records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.M.code, target: w.S2.code, role: 'counselor' });
    await w.A.c.post('/links/counselor-subject', { counselorCode: w.M.code, subjectCode: w.S3.code }); // now M is owner AND linked counselor of S3
    await w.M.c.get(`/subjects/${w.S3.code}/records`); expect(last(w, 'records.read')).toMatchObject({ target: w.S3.code, role: 'designer' }); // fixed order: admin > designer > counselor
    await w.M.c.post(`/subjects/${w.S3.code}/notes`, { text: 'as counselor' }); expect(last(w, 'note.add')).toMatchObject({ actor: w.M.code, role: 'counselor' }); // the route is counselor-only
  });
  it('a login has no chosen role: single-role accounts record their role, a two-role account records none; failures none', async () => {
    const d = w.s.client('10.9.9.1');
    await d.post('/auth/login', { loginId: 'designer.one', password: PW });
    expect(last(w, 'login.success')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.s.client('10.9.9.2').post('/auth/login', { loginId: 'multi.role', password: PW });
    expect(last(w, 'login.success')).toMatchObject({ actor: w.M.code, role: null });
    await w.s.client('10.9.9.3').post('/auth/login', { loginId: 'designer.one', password: 'wrong-password-1' });
    expect(last(w, 'login.failure').role).toBeNull();
  });
  it('the role is never taken from the request (a header or body field is ignored)', async () => {
    await w.D1.c.call('GET', `/subjects/${w.S1.code}/records`, undefined, { headers: { 'x-audhat-role': 'admin' } });
    expect(last(w, 'records.read')).toMatchObject({ actor: w.D1.code, role: 'designer' });
  });
});
