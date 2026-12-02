// Accounts: activation codes, loginId / password rules, login, lockout, rate limit, CSRF, sessions, reset, disable, token hashing.
import { afterEach, describe, expect, it } from 'vitest';
import { makeServer, PW } from './helpers.js';
import { COMMON_PASSWORDS, checkPassword, normalizeLoginId } from '../../server/security.js';

let s;
afterEach(async () => { await s?.close(); });
const DAY = 24 * 3600 * 1000;

describe('loginId normalization', () => {
  it('trims and lowercases before validation; stored and shown in lowercase; login works in any case', async () => {
    s = makeServer(); const admin = await s.admin();
    const created = await admin.post('/users', { roles: ['counselor'] });
    const c = s.client();
    const a = await c.post('/auth/activate', { code: created.body.activationCode, loginId: '  Claude09 ', password: PW });
    expect(a.status).toBe(200); expect(a.body.loginId).toBe('claude09');
    expect(s.db.prepare('SELECT loginId FROM users WHERE code = ?').get(created.body.code).loginId).toBe('claude09');
    for (const id of ['claude09', 'CLAUDE09', 'ClAuDe09']) { const l = await s.client().post('/auth/login', { loginId: id, password: PW }); expect(l.status).toBe(200); expect(l.body.loginId).toBe('claude09'); }
    expect(normalizeLoginId(' AbC ')).toBe('abc');
  });
  it('"Claude09" then "claude09" -> the second is rejected as a duplicate and its code is NOT used up', async () => {
    s = makeServer(); const admin = await s.admin();
    await s.account(admin, ['counselor'], 'Claude09');
    const second = await admin.post('/users', { roles: ['counselor'] });
    const r = await s.client().post('/auth/activate', { code: second.body.activationCode, loginId: 'claude09', password: PW });
    expect(r.status).toBe(409); expect(r.body.error).toBe('login_id_taken');
    const ok = await s.client().post('/auth/activate', { code: second.body.activationCode, loginId: 'claude10', password: PW });
    expect(ok.status).toBe(200);
  });
  it('rules: 4-32 chars of a-z 0-9 . _ - only', async () => {
    s = makeServer(); const admin = await s.admin();
    const bad = ['abc', 'a'.repeat(33), 'has space', '한글아이디', 'semi;colon', 'at@sign', ''];
    for (const id of bad) {
      const created = await admin.post('/users', { roles: ['counselor'] });
      const r = await s.client().post('/auth/activate', { code: created.body.activationCode, loginId: id, password: PW });
      expect([422], id).toContain(r.status);
    }
    const created = await admin.post('/users', { roles: ['counselor'] });
    expect((await s.client().post('/auth/activate', { code: created.body.activationCode, loginId: 'a.b_c-d', password: PW })).status).toBe(200);
  });
});

describe('password rules', () => {
  it('7 chars rejected, 8 accepted; equal to loginId in any case rejected; common list rejected; case-sensitive', async () => {
    s = makeServer(); const admin = await s.admin();
    const tryPw = async (loginId, password) => { const c = await admin.post('/users', { roles: ['counselor'] }); return s.client().post('/auth/activate', { code: c.body.activationCode, loginId, password }); };
    expect((await tryPw('pwtest01', 'x7Kp!m2')).status).toBe(422);
    expect((await tryPw('pwtest02', 'x7Kp!m2Q')).status).toBe(200);
    expect((await tryPw('claude09', 'CLAUDE09')).status).toBe(422);
    expect((await tryPw('claude09', 'claude09')).status).toBe(422);
    expect((await tryPw('claude09', 'ClAuDe09')).status).toBe(422);
    for (const p of ['12345678', 'password', 'qwertyui', '11111111', 'Password', 'PASSWORD1', 'abcd1234']) expect((await tryPw('pwtest03', p)).status, p).toBe(422);
    // no composition rules: a long all-lowercase passphrase is fine
    expect((await tryPw('pwtest04', 'correct horse battery staple')).status).toBe(200);
    // case-sensitive: the stored password is never normalized
    const l1 = await s.client().post('/auth/login', { loginId: 'pwtest02', password: 'x7kp!m2q' });
    expect(l1.status).toBe(401);
    expect((await s.client().post('/auth/login', { loginId: 'pwtest02', password: 'x7Kp!m2Q' })).status).toBe(200);
  });
  it('the common list covers typical 8-character passwords', () => {
    for (const p of ['12345678', 'password', 'qwertyui', '11111111', '00000000', 'abc12345', '1q2w3e4r', 'iloveyou', 'asdfghjk', '87654321']) expect(COMMON_PASSWORDS.has(p), p).toBe(true);
    expect(checkPassword('Zk9#vQ2m').ok).toBe(true);
  });
  it('identical passwords on different accounts both succeed', async () => {
    s = makeServer(); const admin = await s.admin();
    const a = await s.account(admin, ['counselor'], 'same.pw.one'); const b = await s.account(admin, ['counselor'], 'same.pw.two');
    expect(a.password).toBe(b.password);
    expect((await s.client().post('/auth/login', { loginId: 'same.pw.one', password: PW })).status).toBe(200);
    expect((await s.client().post('/auth/login', { loginId: 'same.pw.two', password: PW })).status).toBe(200);
  });
});

describe('activation codes', () => {
  it('single use, expiry after 7 days, unknown code', async () => {
    s = makeServer(); const admin = await s.admin();
    const created = await admin.post('/users', { roles: ['designer'] });
    expect(created.body.code).toBe('D-0001');
    const ok = await s.client().post('/auth/activate', { code: created.body.activationCode, loginId: 'first.try', password: PW });
    expect(ok.status).toBe(200);
    expect((await s.client().post('/auth/activate', { code: created.body.activationCode, loginId: 'second.try', password: PW })).status).toBe(400);
    const late = await admin.post('/users', { roles: ['designer'] });
    s.advance(7 * DAY + 1);
    expect((await s.client().post('/auth/activate', { code: late.body.activationCode, loginId: 'too.late', password: PW })).status).toBe(400);
    expect((await s.client().post('/auth/activate', { code: 'nope-nope-nope', loginId: 'who.knows', password: PW })).status).toBe(400);
  });
  it('a code still works on day 7 minus 1 ms', async () => {
    s = makeServer(); const admin = await s.admin();
    const created = await admin.post('/users', { roles: ['counselor'] });
    s.advance(7 * DAY - 1);
    expect((await s.client().post('/auth/activate', { code: created.body.activationCode, loginId: 'just.in.time', password: PW })).status).toBe(200);
  });
  it('codes are immutable ids per account: counters per prefix, multi-role = one account', async () => {
    s = makeServer(); const admin = await s.admin();
    const d = await admin.post('/users', { roles: ['designer', 'counselor'] });
    const c = await admin.post('/users', { roles: ['counselor'] });
    const d2 = await admin.post('/users', { roles: ['designer'] });
    expect([d.body.code, c.body.code, d2.body.code]).toEqual(['D-0001', 'C-0001', 'D-0002']);
    expect(s.db.prepare('SELECT role FROM user_roles WHERE userId = (SELECT id FROM users WHERE code = ?) ORDER BY role').all('D-0001').map((r) => r.role)).toEqual(['counselor', 'designer']);
    const added = await admin.post(`/users/${c.body.code}/roles`, { role: 'designer' });
    expect(added.body.roles).toEqual(['counselor', 'designer']); expect(added.body.code).toBe('C-0001');
  });
  it('admin accounts cannot be made through the API', async () => {
    s = makeServer(); const admin = await s.admin();
    expect((await admin.post('/users', { roles: ['admin'] })).status).toBe(403);
  });
});

describe('login: generic errors, lockout, IP limit', () => {
  it('unknown id / wrong password / locked / disabled / not activated give the same answer', async () => {
    s = makeServer(); const admin = await s.admin();
    const a = await s.account(admin, ['counselor'], 'victim.one');
    const b = await s.account(admin, ['counselor'], 'victim.two');
    const pending = await admin.post('/users', { roles: ['counselor'] });
    await admin.post(`/users/${b.code}/disable`);
    for (let i = 0; i < 5; i += 1) await s.client().post('/auth/login', { loginId: 'victim.one', password: 'wrong-pass-9' });
    const answers = [];
    for (const [id, pw] of [['nobody.here', PW], ['victim.one', 'wrong-pass-9'], ['victim.one', PW], ['victim.two', PW], ['victim.two', 'wrong-pass-9']]) { const r = await s.client().post('/auth/login', { loginId: id, password: pw }); answers.push([r.status, JSON.stringify(r.body)]); }
    expect(new Set(answers.map((x) => x.join('|'))).size).toBe(1);
    expect(answers[0][0]).toBe(401);
    expect(a.code).toBeTruthy(); expect(pending.status).toBe(201);
  });
  it('5 failures lock the account for 15 minutes (even the right password fails), then it works again', async () => {
    s = makeServer(); const admin = await s.admin();
    await s.account(admin, ['counselor'], 'lock.me.out');
    for (let i = 0; i < 4; i += 1) expect((await s.client().post('/auth/login', { loginId: 'lock.me.out', password: 'wrong-pass-9' })).status).toBe(401);
    expect((await s.client().post('/auth/login', { loginId: 'lock.me.out', password: PW })).status).toBe(200); // 4 failures then success resets the counter
    for (let i = 0; i < 5; i += 1) await s.client().post('/auth/login', { loginId: 'lock.me.out', password: 'wrong-pass-9' });
    expect((await s.client().post('/auth/login', { loginId: 'lock.me.out', password: PW })).status).toBe(401);
    s.advance(15 * 60 * 1000 - 1000);
    expect((await s.client().post('/auth/login', { loginId: 'lock.me.out', password: PW })).status).toBe(401);
    s.advance(2000);
    expect((await s.client().post('/auth/login', { loginId: 'lock.me.out', password: PW })).status).toBe(200);
  });
  it('per-IP limit: the 4th attempt from one address is refused, another address is not', async () => {
    s = makeServer({ ipLimit: { max: 3, windowMs: 600000 } });
    for (let i = 0; i < 3; i += 1) expect((await s.client('1.1.1.1').post('/auth/login', { loginId: 'nobody.here', password: 'x' })).status).toBe(401);
    expect((await s.client('1.1.1.1').post('/auth/login', { loginId: 'nobody.here', password: 'x' })).status).toBe(429);
    expect((await s.client('2.2.2.2').post('/auth/login', { loginId: 'nobody.here', password: 'x' })).status).toBe(401);
    s.advance(601000);
    expect((await s.client('1.1.1.1').post('/auth/login', { loginId: 'nobody.here', password: 'x' })).status).toBe(401);
  });
});

describe('sessions, cookie, CSRF, headers', () => {
  it('cookie flags; logout revokes; expiry after 12 h; only the hash is stored', async () => {
    s = makeServer({ env: { NODE_ENV: 'production' } }); const admin = await s.admin();
    const acc = await s.account(admin, ['counselor'], 'cookie.test');
    const login = await s.client().call('POST', '/auth/login', { loginId: 'cookie.test', password: PW }, { raw: true });
    const set = String(login.headers['set-cookie']);
    expect(set).toMatch(/HttpOnly/i); expect(set).toMatch(/SameSite=Strict/i); expect(set).toMatch(/Secure/i);
    const token = login.cookies[0].value;
    expect(JSON.stringify(s.db.prepare('SELECT * FROM sessions').all())).not.toContain(token);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE tokenHash = ?').get(token).n).toBe(0);
    const old = acc.c.cookie;
    expect((await acc.c.get('/me')).status).toBe(200);
    await acc.c.post('/auth/logout');
    const replay = s.client(); replay.cookie = old;
    expect((await replay.get('/me')).status).toBe(401);
    const c2 = s.client(); await c2.post('/auth/login', { loginId: 'cookie.test', password: PW });
    s.advance(12 * 3600 * 1000 + 1);
    expect((await c2.get('/me')).status).toBe(401);
  });
  it('no raw token or password anywhere in the database', async () => {
    s = makeServer(); const admin = await s.admin();
    const created = await admin.post('/users', { roles: ['counselor'] });
    const c = s.client(); await c.post('/auth/activate', { code: created.body.activationCode, loginId: 'hash.check', password: 'unique-Pass-777' });
    await c.post('/auth/login', { loginId: 'hash.check', password: 'unique-Pass-777' });
    const dump = JSON.stringify(['users', 'invites', 'sessions', 'audit_log'].map((t) => s.db.prepare(`SELECT * FROM ${t}`).all()));
    expect(dump).not.toContain(created.body.activationCode); expect(dump).not.toContain(c.cookie); expect(dump).not.toContain('unique-Pass-777');
    expect(s.db.prepare('SELECT passwordHash FROM users WHERE loginId = ?').get('hash.check').passwordHash).toMatch(/^scrypt\$/);
  });
  it('CSRF: state-changing requests need the custom header and a same-origin Origin', async () => {
    s = makeServer(); const admin = await s.admin();
    expect((await admin.post('/users', { roles: ['counselor'] }, { csrf: false })).status).toBe(403);
    expect((await admin.post('/users', { roles: ['counselor'] }, { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await admin.post('/users', { roles: ['counselor'] }, { headers: { origin: 'http://localhost:80' } })).status).toBe(201);
    expect((await admin.get('/me', { csrf: false })).status).toBe(200); // reads need no header
    expect((await s.client().post('/auth/login', { loginId: 'root.admin', password: PW }, { csrf: false })).status).toBe(403);
  });
  it('security headers, no CORS, schema validation, generic 404', async () => {
    s = makeServer(); const admin = await s.admin();
    const r = await admin.get('/me');
    expect(r.headers['content-security-policy']).toContain("default-src 'self'"); expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY'); expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    expect((await admin.post('/users', { roles: ['counselor'], extra: 1 })).status).toBe(422);
    expect((await admin.post('/users', { roles: 'counselor' })).status).toBe(422);
    expect((await s.client().post('/auth/login', { loginId: 5, password: 'x' })).status).toBe(422);
    expect((await admin.get('/no/such/route')).status).toBe(404);
  });
});

describe('reset codes and disabling', () => {
  it('reset: new one-time code, old password stops working, sessions revoked, single use, expires', async () => {
    s = makeServer(); const admin = await s.admin();
    const d = await s.account(admin, ['designer'], 'reset.me');
    const r = await admin.post(`/users/${d.code}/reset-code`);
    expect(r.status).toBe(200); expect(r.body.purpose).toBe('reset');
    const anon = s.client();
    expect((await anon.post('/auth/reset', { code: r.body.resetCode, password: 'short' })).status).toBe(422);
    expect((await anon.post('/auth/reset', { code: r.body.resetCode, password: 'RESET.ME' })).status).toBe(422);
    expect((await anon.post('/auth/reset', { code: r.body.resetCode, password: 'brand-New-Pw-5' })).status).toBe(200);
    expect((await anon.post('/auth/reset', { code: r.body.resetCode, password: 'another-Pw-6x' })).status).toBe(400);
    expect((await d.c.get('/me')).status).toBe(401); // old session revoked
    expect((await s.client().post('/auth/login', { loginId: 'reset.me', password: PW })).status).toBe(401);
    expect((await s.client().post('/auth/login', { loginId: 'reset.me', password: 'brand-New-Pw-5' })).status).toBe(200);
    const r2 = await admin.post(`/users/${d.code}/reset-code`);
    s.advance(7 * DAY + 1);
    expect((await anon.post('/auth/reset', { code: r2.body.resetCode, password: 'yet-Another-9' })).status).toBe(400);
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'password.reset'").get().n).toBe(1);
  });
  it('a reset code for a never-activated account is a new activation code (the old one stops working)', async () => {
    s = makeServer(); const admin = await s.admin();
    const created = await admin.post('/users', { roles: ['counselor'] });
    const again = await admin.post(`/users/${created.body.code}/reset-code`);
    expect(again.body.purpose).toBe('activation');
    expect((await s.client().post('/auth/activate', { code: created.body.activationCode, loginId: 'old.code.id', password: PW })).status).toBe(400);
    expect((await s.client().post('/auth/activate', { code: again.body.activationCode, loginId: 'new.code.id', password: PW })).status).toBe(200);
  });
  it('disabled accounts cannot log in, their sessions die, and the account row stays', async () => {
    s = makeServer(); const admin = await s.admin();
    const c = await s.account(admin, ['counselor'], 'to.disable');
    expect((await admin.post(`/users/${c.code}/disable`)).body.status).toBe('disabled');
    expect((await c.c.get('/me')).status).toBe(401);
    expect((await s.client().post('/auth/login', { loginId: 'to.disable', password: PW })).status).toBe(401);
    expect(s.db.prepare('SELECT status FROM users WHERE code = ?').get(c.code).status).toBe('disabled');
    expect(() => s.db.prepare('DELETE FROM users WHERE code = ?').run(c.code)).toThrow(/never deleted/);
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'account.disable' AND target = ?").get(c.code).n).toBe(1);
  });
  it('the CLI helper creates the first admin, refuses weak passwords, and resets an existing admin', async () => {
    s = makeServer();
    expect(() => s.svc.createAdmin({ loginId: 'boss', password: '12345678' })).toThrow();
    expect(s.svc.createAdmin({ loginId: 'Boss.One', password: PW })).toEqual({ code: 'A-0001', created: true });
    expect(s.svc.createAdmin({ loginId: 'boss.one', password: 'a-newer-pass-2' })).toEqual({ code: 'A-0001', created: false });
    expect((await s.client().post('/auth/login', { loginId: 'boss.one', password: 'a-newer-pass-2' })).status).toBe(200);
  });
});

describe('TRUST_PROXY', () => {
  it('off by default (X-Forwarded-For ignored); on = the real client address is used for the IP limit', async () => {
    const { trustProxyOf } = await import('../../server/app.js');
    expect(trustProxyOf({})).toBe(false); expect(trustProxyOf({ TRUST_PROXY: '1' })).toBe(true); expect(trustProxyOf({ AUDHAT_TRUST_PROXY: 'true' })).toBe(true); expect(trustProxyOf({ TRUST_PROXY: '2' })).toBe(2);
    s = makeServer({ ipLimit: { max: 2, windowMs: 600000 } }); // off: all requests come from the proxy's address
    const hit = (xff) => s.app.inject({ method: 'POST', url: '/auth/login', remoteAddress: '10.9.9.9', headers: { 'x-audhat-csrf': '1', 'x-forwarded-for': xff }, payload: { loginId: 'nobody.here', password: 'x' } });
    await hit('1.1.1.1'); await hit('2.2.2.2');
    expect((await hit('3.3.3.3')).statusCode).toBe(429);
    await s.close();
    s = makeServer({ ipLimit: { max: 2, windowMs: 600000 }, env: { TRUST_PROXY: '1' } }); // on: each forwarded client has its own budget
    await hit('1.1.1.1'); await hit('1.1.1.1');
    expect((await hit('1.1.1.1')).statusCode).toBe(429);
    expect((await hit('2.2.2.2')).statusCode).toBe(401);
  });
});
