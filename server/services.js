// Domain logic (synchronous, on one SQLite connection). The routes in app.js only parse input and call these.
// Every function that changes more than one row runs inside tx().
import { tx } from './db.js';
import { canonicalJson, checkLoginId, checkPassword, hashPassword, newToken, tokenHash, verifyPassword, DUMMY_HASH } from './security.js';
import { normalizeRecord, RECORD_MODES } from '../src/storage/interface.js';
import { parseSettingsJson } from '../src/designer/io.js';
import { validatePlan } from '../src/designer/individual.js';
import { resolveSettings } from '../src/designer/resolveSettings.js';
import { retagRecord } from '../src/designer/retag.js';
import { evaluateWithSettings } from '../src/designer/evaluate.js';

export const ROLES = Object.freeze(['admin', 'designer', 'counselor', 'subject']);
const PREFIX = { admin: 'A', designer: 'D', counselor: 'C', subject: 'S' };
export const INVITE_MS = 7 * 24 * 3600 * 1000; // activation code
export const RESET_MS = 24 * 3600 * 1000; // password reset code (shorter: it opens an account that already exists)
export const SESSION_MS = 12 * 3600 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
export const MAX_FAILURES = 5;
export const REGULAR_MODE = 'regular';

export class HttpError extends Error {
  constructor(status, code, message) { super(message ?? code); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new HttpError(status, code, message); };
const iso = (d) => d.toISOString();

export function createServices({ db, now = () => new Date() }) {
  const one = (sql, ...p) => db.prepare(sql).get(...p) ?? null;
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const at = () => iso(now());
  const isAdmin = (u) => u.roles.includes('admin');

  // ------------------------------------------------------------ users
  const rolesOf = (userId) => all('SELECT role FROM user_roles WHERE userId = ? ORDER BY role', userId).map((r) => r.role);
  const hydrate = (row) => (row ? { ...row, roles: rolesOf(row.id), resultDisclosure: Boolean(row.resultDisclosure) } : null);
  const userById = (id) => hydrate(one('SELECT * FROM users WHERE id = ?', id));
  const userByCode = (code) => hydrate(one('SELECT * FROM users WHERE code = ?', code));
  const codeOf = (id) => one('SELECT code FROM users WHERE id = ?', id)?.code ?? null;

  /** `role` = the role the actor acted as (decided by the server, never sent by the client); null when there is no single answer (e.g. a login of a two-role account). */
  const audit = (actor, action, target = null, role = null) => { run('INSERT INTO audit_log(actor, action, target, at, role) VALUES (?,?,?,?,?)', actor ?? 'anonymous', action, target, at(), role); };
  /** The only role of an account, or null when it has several (a login does not choose one). */
  const soleRole = (u) => (u.roles.length === 1 ? u.roles[0] : null);

  // ------------------------------------------------------------ participant profile (이름·생년월일): its OWN table, never in records / settings / logs / exports
  const KST_MS = 9 * 3600 * 1000;
  const todayKst = () => new Date(now().getTime() + KST_MS).toISOString().slice(0, 10);
  const isRealDate = (text) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? '')) return false; const d = new Date(`${text}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text; };
  /** { name, birthDate } checked. The error messages never repeat what was typed. */
  function checkProfile({ name, birthDate } = {}) {
    const n = typeof name === 'string' ? name.trim() : '';
    if (n.length < 1 || n.length > 40) fail(422, 'bad_profile', '이름은 1~40자로 적어 주세요');
    if (!isRealDate(birthDate) || birthDate < '1900-01-01') fail(422, 'bad_profile', '생년월일은 YYYY-MM-DD 형식의 올바른 날짜로 적어 주세요');
    if (birthDate > todayKst()) fail(422, 'bad_profile', '생년월일은 오늘 이후일 수 없어요');
    return { name: n, birthDate };
  }
  const storeProfile = (subjectId, p) => run('INSERT INTO subject_profiles(subjectId, name, birthDate, updatedAt) VALUES (?,?,?,?) ON CONFLICT(subjectId) DO UPDATE SET name = excluded.name, birthDate = excluded.birthDate, updatedAt = excluded.updatedAt', subjectId, p.name, p.birthDate, at());
  const profileOf = (subjectId) => { const r = one('SELECT name, birthDate FROM subject_profiles WHERE subjectId = ?', subjectId); return r ? { name: r.name, birthDate: r.birthDate } : null; };

  function nextCode(prefix) {
    run('INSERT INTO code_counters(prefix, n) VALUES (?, 1) ON CONFLICT(prefix) DO UPDATE SET n = n + 1', prefix);
    return `${prefix}-${String(one('SELECT n FROM code_counters WHERE prefix = ?', prefix).n).padStart(4, '0')}`;
  }
  const primaryPrefix = (roles) => PREFIX[ROLES.find((r) => roles.includes(r))];

  function issueInvite(userId, purpose) {
    run('UPDATE invites SET usedAt = ? WHERE userId = ? AND usedAt IS NULL', at(), userId); // an older unused code is superseded
    const token = newToken(24);
    const expiresAt = iso(new Date(now().getTime() + (purpose === 'reset' ? RESET_MS : INVITE_MS)));
    run('INSERT INTO invites(userId, tokenHash, purpose, createdAt, expiresAt) VALUES (?,?,?,?,?)', userId, tokenHash(token), purpose, at(), expiresAt);
    return { code: token, expiresAt };
  }

  /** Create an account (invited, no loginId yet). Returns { code, activationCode, expiresAt }. actor = the creating user. */
  function createUser(actor, { roles, ownerDesignerCode = null, name = null, birthDate = null }) {
    if (!Array.isArray(roles) || roles.length === 0 || new Set(roles).size !== roles.length || roles.some((r) => !ROLES.includes(r))) fail(422, 'bad_roles', '역할이 올바르지 않아요');
    if (roles.includes('admin')) fail(403, 'admin_cli_only', '관리자 계정은 서버 명령(CLI)으로만 만들 수 있어요');
    if (roles.includes('subject') && roles.length > 1) fail(422, 'subject_single_role', '참가자 계정은 다른 역할과 함께 만들 수 없어요');
    const isSubject = roles.includes('subject');
    if (!isAdmin(actor)) fail(403, 'forbidden', '권한이 없어요'); // accounts of every kind (participants included) are created by an admin only
    const given = (name !== null && name !== undefined) || (birthDate !== null && birthDate !== undefined);
    if (given && !isSubject) fail(422, 'profile_only_subjects', '이름·생년월일은 참가자에게만 정해요');
    const profile = given ? checkProfile({ name, birthDate }) : null; // optional here: both or neither
    return tx(db, () => {
      let owner = null;
      if (isSubject) {
        if (ownerDesignerCode) {
          const d = userByCode(ownerDesignerCode);
          if (!d || !d.roles.includes('designer') || d.status === 'disabled') fail(422, 'bad_owner', '담당 설계자를 찾을 수 없어요');
          owner = d.id;
        }
      } else if (ownerDesignerCode) fail(422, 'owner_only_subjects', '담당 설계자는 참가자에게만 정해요');
      const code = nextCode(primaryPrefix(roles));
      const info = run('INSERT INTO users(code, status, ownerDesignerId, createdBy, createdAt) VALUES (?,?,?,?,?)', code, 'invited', owner, actor.id, at());
      const id = Number(info.lastInsertRowid);
      for (const r of roles) run('INSERT INTO user_roles(userId, role) VALUES (?,?)', id, r);
      if (profile) { storeProfile(id, profile); audit(actor.code, 'profile.set', code, 'admin'); } // the audit row names the account only, never the values
      const inv = issueInvite(id, 'activation');
      audit(actor.code, 'account.create', code, 'admin');
      return { code, roles, activationCode: inv.code, expiresAt: inv.expiresAt };
    });
  }

  function addRole(actor, code, role) {
    if (!['designer', 'counselor'].includes(role)) fail(422, 'bad_roles', '더할 수 있는 역할은 설계자·상담가예요');
    const u = userByCode(code);
    if (!u) fail(404, 'not_found');
    if (u.roles.includes('subject')) fail(422, 'subject_single_role', '참가자 계정에는 역할을 더할 수 없어요');
    run('INSERT OR IGNORE INTO user_roles(userId, role) VALUES (?,?)', u.id, role);
    audit(actor.code, `account.role.add:${role}`, code, 'admin');
    return { code, roles: rolesOf(u.id) };
  }

  function disableUser(actor, code) {
    const u = userByCode(code);
    if (!u) fail(404, 'not_found');
    if (u.id === actor.id) fail(422, 'cannot_disable_self', '자기 자신은 비활성화할 수 없어요');
    tx(db, () => {
      run("UPDATE users SET status = 'disabled' WHERE id = ?", u.id);
      run('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL', at(), u.id);
      run('UPDATE invites SET usedAt = ? WHERE userId = ? AND usedAt IS NULL', at(), u.id);
      audit(actor.code, 'account.disable', code, 'admin');
    });
    return { code, status: 'disabled' };
  }

  /** admin: bring a disabled account back (sessions stay revoked: the user logs in again). A never-activated account goes back to 'invited' (issue a code). */
  function enableUser(actor, code) {
    const u = userByCode(code);
    if (!u) fail(404, 'not_found');
    if (u.status !== 'disabled') fail(409, 'not_disabled', '비활성화된 계정이 아니에요');
    return tx(db, () => {
      const status = u.passwordHash ? 'active' : 'invited';
      run('UPDATE users SET status = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ?', status, u.id);
      audit(actor.code, 'account.enable', code, 'admin');
      return { code, status };
    });
  }

  /** admin only: any non-admin account. A never-activated account gets a new activation code instead. */
  function issueResetCode(actor, code) {
    if (!isAdmin(actor)) fail(403, 'forbidden', '권한이 없어요');
    const u = userByCode(code);
    if (!u) fail(404, 'not_found');
    if (u.roles.includes('admin')) fail(403, 'admin_cli_only', '관리자 비밀번호는 서버 명령(CLI)으로만 바꿔요');
    if (u.status === 'disabled') fail(409, 'disabled', '비활성화된 계정이에요');
    return tx(db, () => {
      const purpose = u.status === 'invited' ? 'activation' : 'reset';
      const inv = issueInvite(u.id, purpose);
      audit(actor.code, purpose === 'reset' ? 'password.reset-code' : 'account.activation-code', code, 'admin');
      return { code, purpose, resetCode: inv.code, activationCode: purpose === 'activation' ? inv.code : undefined, expiresAt: inv.expiresAt };
    });
  }

  function findInvite(token, purpose) {
    const inv = one('SELECT * FROM invites WHERE tokenHash = ? AND purpose = ?', tokenHash(token), purpose);
    if (!inv || inv.usedAt || inv.expiresAt <= at()) return null;
    return inv;
  }

  function activate({ code, loginId, password, name, birthDate }) {
    return tx(db, () => {
      const inv = findInvite(code, 'activation');
      if (!inv) fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
      const user = userById(inv.userId);
      if (!user || user.status !== 'invited') fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
      const profile = user.roles.includes('subject') ? checkProfile({ name, birthDate }) : null; // a new participant must give both; other accounts have none
      const id = checkLoginId(loginId);
      if (!id.ok) fail(422, 'bad_login_id', id.error);
      const pw = checkPassword(password, id.loginId);
      if (!pw.ok) fail(422, 'bad_password', pw.error);
      if (one('SELECT 1 AS x FROM users WHERE loginId = ?', id.loginId)) fail(409, 'login_id_taken', '이미 쓰는 아이디예요. 다른 아이디를 정해 주세요');
      run("UPDATE users SET loginId = ?, passwordHash = ?, status = 'active', passwordChangedAt = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ?", id.loginId, hashPassword(password), at(), user.id);
      run('UPDATE invites SET usedAt = ? WHERE id = ?', at(), inv.id);
      if (profile) storeProfile(user.id, profile);
      audit(user.code, 'account.activate', user.code, soleRole(user));
      return { code: user.code, loginId: id.loginId };
    });
  }

  function resetPassword({ code, password }) {
    return tx(db, () => {
      const inv = findInvite(code, 'reset');
      if (!inv) fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
      const user = userById(inv.userId);
      if (!user || user.status !== 'active') fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
      const pw = checkPassword(password, user.loginId);
      if (!pw.ok) fail(422, 'bad_password', pw.error);
      run('UPDATE users SET passwordHash = ?, passwordChangedAt = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ?', hashPassword(password), at(), user.id);
      run('UPDATE invites SET usedAt = ? WHERE id = ?', at(), inv.id);
      run('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL', at(), user.id);
      audit(user.code, 'password.reset', user.code, soleRole(user));
      return { code: user.code };
    });
  }

  // ------------------------------------------------------------ login / sessions
  const GENERIC = () => fail(401, 'login_failed', '아이디 또는 비밀번호가 맞지 않아요');
  /** Same error for unknown id / wrong password / locked / disabled / not yet activated. Returns { token, user }. */
  function login({ loginId, password }) {
    const id = checkLoginId(loginId);
    const row = id.ok ? one('SELECT * FROM users WHERE loginId = ?', id.loginId) : null;
    if (!row) { verifyPassword(String(password ?? ''), DUMMY_HASH); audit(null, 'login.failure', null); GENERIC(); }
    const locked = row.lockedUntil && row.lockedUntil > at();
    const okPw = verifyPassword(String(password ?? ''), row.passwordHash);
    if (row.status !== 'active' || locked) { audit(row.code, 'login.failure', row.code); GENERIC(); }
    if (!okPw) {
      const failures = row.failedAttempts + 1;
      if (failures >= MAX_FAILURES) run('UPDATE users SET failedAttempts = 0, lockedUntil = ? WHERE id = ?', iso(new Date(now().getTime() + LOCK_MS)), row.id);
      else run('UPDATE users SET failedAttempts = ? WHERE id = ?', failures, row.id);
      audit(row.code, failures >= MAX_FAILURES ? 'login.locked' : 'login.failure', row.code, null);
      GENERIC();
    }
    run('UPDATE users SET failedAttempts = 0, lockedUntil = NULL WHERE id = ?', row.id);
    const token = newToken(32);
    run('INSERT INTO sessions(userId, tokenHash, createdAt, expiresAt) VALUES (?,?,?,?)', row.id, tokenHash(token), at(), iso(new Date(now().getTime() + SESSION_MS)));
    audit(row.code, 'login.success', row.code, soleRole(userById(row.id)));
    return { token, user: userById(row.id) };
  }
  function userForSession(token) {
    if (!token) return null;
    const s = one('SELECT * FROM sessions WHERE tokenHash = ?', tokenHash(token));
    if (!s || s.revokedAt || s.expiresAt <= at()) return null;
    const u = userById(s.userId);
    return u && u.status === 'active' ? { ...u, sessionId: s.id } : null;
  }
  function logout(token, user) {
    run('UPDATE sessions SET revokedAt = ? WHERE tokenHash = ? AND revokedAt IS NULL', at(), tokenHash(token));
    audit(user.code, 'logout', user.code, soleRole(user));
  }

  // ------------------------------------------------------------ subjects, scope, links
  const activeLink = (counselorId, subjectId) => Boolean(one('SELECT 1 AS x FROM counselor_subjects WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL', counselorId, subjectId));
  /** Data scope, checked per relationship (never widened by another role of the same account). */
  const canReadSubject = (u, s) => isAdmin(u) || (u.roles.includes('designer') && s.ownerDesignerId === u.id) || (u.roles.includes('counselor') && activeLink(u.id, s.id));
  /** Which role gave this actor the right to read this subject (admin, then the owning designer, then a linked counselor). Chosen by the server for the audit log. */
  const accessVia = (u, s) => (isAdmin(u) ? 'admin' : (u.roles.includes('designer') && s.ownerDesignerId === u.id ? 'designer' : (u.roles.includes('counselor') && activeLink(u.id, s.id) ? 'counselor' : null)));
  const canManageSubject = (u, s) => isAdmin(u) || (u.roles.includes('designer') && s.ownerDesignerId === u.id);
  function subjectOrThrow(code) { // unknown code and not-allowed look the same to the caller (no enumeration)
    const s = userByCode(code);
    return s && s.roles.includes('subject') ? s : null;
  }
  const settingsSourceOf = (s) => {
    const d = s.ownerDesignerId ? activeVersionOf('DESIGNER', s.ownerDesignerId) : null;
    if (d !== null) return { ownerType: 'DESIGNER', version: d };
    const sys = activeVersionOf('SYSTEM', SYSTEM_OWNER);
    return sys !== null ? { ownerType: 'SYSTEM', version: sys } : { ownerType: 'CONFIG', version: null };
  };
  const subjectView = (s) => ({ code: s.code, status: s.status, resultDisclosure: s.resultDisclosure, ownerDesignerCode: s.ownerDesignerId ? codeOf(s.ownerDesignerId) : null, settingsSource: settingsSourceOf(s) });

  const recordStats = (s) => { const r = one("SELECT COUNT(*) AS n, MAX(json_extract(raw, '$.recordedAt')) AS last FROM records WHERE subjectId = ?", s.id); return { recordCount: r.n, lastRecordAt: r.last ?? null }; };
  /** Who may read a participant's name / birth date / consultation records: the admin, and a counselor linked to that participant. NOT designers, participants (not even their own), anyone else. */
  const canReadProfile = (u, s) => isAdmin(u) || (u.roles.includes('counselor') && activeLink(u.id, s.id));
  const lastConsultOf = (s) => one('SELECT MAX(consultDate) AS d FROM consultations WHERE subjectId = ? AND consultDate <= ?', s.id, todayKst())?.d ?? null;
  function listSubjects(u) {
    const rows = all("SELECT u.* FROM users u JOIN user_roles r ON r.userId = u.id AND r.role = 'subject' ORDER BY u.code").map(hydrate);
    return rows.filter((s) => canReadSubject(u, s)).map((s) => ({ ...subjectView(s), ...recordStats(s), ...(canReadProfile(u, s) ? { profile: profileOf(s.id), lastConsultDate: lastConsultOf(s) } : {}) }));
  }
  /** One participant's profile: admin and linked counselors only. { code, profile: {name, birthDate} | null } */
  function readProfile(actor, code) {
    const s = subjectOrThrow(code);
    if (!s || !canReadProfile(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    return { code: s.code, profile: profileOf(s.id) };
  }
  /** Admin only: set or correct a participant's name / birth date (an existing account without a profile gets one here). The audit row names the account, not the values. */
  function setProfile(actor, code, input) {
    const s = subjectOrThrow(code);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    const p = checkProfile(input);
    tx(db, () => { storeProfile(s.id, p); audit(actor.code, 'profile.set', s.code, 'admin'); });
    return { code: s.code, profile: p };
  }

  // ------------------------------------------------------------ consultation records (append-only): counselor redesign stage 2
  const MEMO_MAX = 5000;
  const consultView = (r, version) => ({ id: r.id, consultDate: r.consultDate, memo: { story: r.story, opinion: r.opinion, prescription: r.prescription }, savedAt: r.savedAt, authorCode: codeOf(r.counselorId), version });
  function consultRows(s) {
    const rows = all('SELECT * FROM consultations WHERE subjectId = ? ORDER BY id', s.id);
    const n = new Map();
    return rows.map((r) => { const v = (n.get(r.consultDate) ?? 0) + 1; n.set(r.consultDate, v); return consultView(r, v); });
  }
  /** Every saved version (oldest first) and `current` = the latest version of each consult date. Admin (read) and linked counselors. */
  function readConsultations(actor, code) {
    const s = subjectOrThrow(code);
    if (!s || !canReadProfile(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    const versions = consultRows(s);
    const latest = new Map(); for (const v of versions) latest.set(v.consultDate, v);
    audit(actor.code, 'consult.read', s.code, isAdmin(actor) ? 'admin' : 'counselor');
    return { code: s.code, versions, current: [...latest.values()].sort((a, b) => (a.consultDate < b.consultDate ? -1 : a.consultDate > b.consultDate ? 1 : 0)) };
  }
  /** Save a NEW version of the consultation of one date (linked counselors only). Saving the same content again stores nothing. Nothing is edited or deleted. */
  function saveConsultation(actor, code, { consultDate, story = '', opinion = '', prescription = '' } = {}) {
    const s = subjectOrThrow(code);
    if (!s || !actor.roles.includes('counselor') || !activeLink(actor.id, s.id)) fail(403, 'forbidden', '권한이 없어요');
    if (!isRealDate(consultDate)) fail(422, 'bad_consult', '상담일은 YYYY-MM-DD 형식의 올바른 날짜로 적어 주세요');
    const fields = { story, opinion, prescription };
    for (const v of Object.values(fields)) if (typeof v !== 'string' || v.length > MEMO_MAX) fail(422, 'bad_consult', `메모는 ${MEMO_MAX}자까지 쓸 수 있어요`);
    return tx(db, () => {
      const prev = one('SELECT * FROM consultations WHERE subjectId = ? AND consultDate = ? ORDER BY id DESC LIMIT 1', s.id, consultDate);
      if (prev && prev.story === story && prev.opinion === opinion && prev.prescription === prescription) {
        return { saved: false, ...consultRows(s).filter((v) => v.id === prev.id)[0] };
      }
      const info = run('INSERT INTO consultations(subjectId, counselorId, consultDate, story, opinion, prescription, savedAt) VALUES (?,?,?,?,?,?,?)', s.id, actor.id, consultDate, story, opinion, prescription, at());
      audit(actor.code, 'consult.save', s.code, 'counselor'); // account code only: no date text, no memo text
      return { saved: true, ...consultRows(s).filter((v) => v.id === Number(info.lastInsertRowid))[0] };
    });
  }

  // ------------------------------------------------------------ individual design (개별 설계): per-participant activity selection, append-only versions
  // Written ONLY by the designer who owns the participant; read by that designer and the admin; the participant reads their own active one (the app filters the candidate pool with it).
  // Counselors, other designers and everyone else get nothing (403, same answer as an unknown code). Rows are immutable (triggers); "use" moves a pointer.
  const canWritePlan = (u, s) => Boolean(s) && u.roles.includes('designer') && s.ownerDesignerId === u.id;
  const canReadPlan = (u, s) => Boolean(s) && (canWritePlan(u, s) || isAdmin(u));
  const planActiveOf = (s) => one('SELECT version FROM subject_plan_active WHERE subjectId = ?', s.id)?.version ?? null;
  const planAuthor = (s, version) => one("SELECT actor FROM audit_log WHERE action = 'plan.create' AND target = ? ORDER BY id LIMIT 1", `${s.code}#${version}`)?.actor ?? null;
  const planView = (s, r, active) => ({ version: r.version, savedAt: r.savedAt, note: r.note, active: r.version === active, authorCode: planAuthor(s, r.version) });
  const planSubject = (actor, code, mode) => { const s = subjectOrThrow(code); if (!(mode === 'write' ? canWritePlan(actor, s) : canReadPlan(actor, s))) fail(403, 'forbidden', '권한이 없어요'); return s; };
  function listPlanVersions(actor, code) {
    const s = planSubject(actor, code, 'read'); const active = planActiveOf(s);
    return { code: s.code, versions: all('SELECT version, savedAt, note FROM subject_plans WHERE subjectId = ? ORDER BY version', s.id).map((r) => planView(s, r, active)) };
  }
  function getPlanVersion(actor, code, version) {
    const s = planSubject(actor, code, 'read');
    const r = one('SELECT * FROM subject_plans WHERE subjectId = ? AND version = ?', s.id, version);
    return r ? { ...planView(s, r, planActiveOf(s)), document: JSON.parse(r.document) } : null;
  }
  function createPlanVersion(actor, code, { document, note = '' } = {}) {
    const s = planSubject(actor, code, 'write');
    const v = validatePlan(document ?? null);
    if (!v.document) fail(422, 'bad_plan', v.errors.join(' / '));
    if (typeof note !== 'string' || note.length > 200) fail(422, 'bad_plan', 'note는 200자 이하의 글이어야 해요');
    return tx(db, () => {
      const version = (one('SELECT MAX(version) AS v FROM subject_plans WHERE subjectId = ?', s.id).v ?? 0) + 1; const savedAt = at();
      run('INSERT INTO subject_plans(subjectId, version, document, savedAt, note) VALUES (?,?,?,?,?)', s.id, version, JSON.stringify({ ...v.document, planVersion: version, savedAt }), savedAt, note);
      audit(actor.code, 'plan.create', `${s.code}#${version}`, 'designer'); // codes only: no activity list, no note text
      return { version, savedAt, note };
    });
  }
  function activatePlanVersion(actor, code, version) {
    const s = planSubject(actor, code, 'write');
    return tx(db, () => {
      if (!one('SELECT 1 AS x FROM subject_plans WHERE subjectId = ? AND version = ?', s.id, version)) fail(404, 'not_found');
      run('INSERT INTO subject_plan_active(subjectId, version) VALUES (?,?) ON CONFLICT(subjectId) DO UPDATE SET version = excluded.version', s.id, version);
      audit(actor.code, 'plan.activate', `${s.code}#${version}`, 'designer');
      return { version, active: true };
    });
  }
  /** The plan in use ({ version, document }) or { version: null, document: null } — nothing selected = today's behavior. */
  const activePlanOf = (s) => { const v = planActiveOf(s); if (v === null) return { version: null, document: null }; const r = one('SELECT document FROM subject_plans WHERE subjectId = ? AND version = ?', s.id, v); return { version: v, document: JSON.parse(r.document) }; };
  function readActivePlan(actor, code) { const s = planSubject(actor, code, 'read'); return { code: s.code, ...activePlanOf(s) }; }
  function myPlan(user) {
    if (!user.roles.includes('subject')) fail(403, 'forbidden', '참가자만 볼 수 있어요');
    return activePlanOf(user);
  }

  /** Counselor links and the owner designer of a subject are managed by an admin only. */
  function link(actor, counselorCode, subjectCode) {
    const s = subjectOrThrow(subjectCode); const c = userByCode(counselorCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    if (!c || !c.roles.includes('counselor') || c.status === 'disabled') fail(422, 'bad_counselor', '상담가를 찾을 수 없어요');
    return tx(db, () => {
      if (!activeLink(c.id, s.id)) run('INSERT INTO counselor_subjects(counselorId, subjectId, linkedAt) VALUES (?,?,?)', c.id, s.id, at());
      audit(actor.code, 'link.add', `${c.code}>${s.code}`, 'admin');
      return { counselorCode: c.code, subjectCode: s.code, linked: true };
    });
  }
  function unlink(actor, counselorCode, subjectCode) {
    const s = subjectOrThrow(subjectCode); const c = userByCode(counselorCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    if (!c) fail(404, 'not_found');
    run('UPDATE counselor_subjects SET unlinkedAt = ? WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL', at(), c.id, s.id);
    audit(actor.code, 'link.remove', `${c.code}>${s.code}`, 'admin');
    return { counselorCode: c.code, subjectCode: s.code, linked: false };
  }
  /** B2b: who is linked to a subject (admin only). History keeps the unlinked ones with the time they were unlinked; nothing is deleted. */
  function listLinks(actor, subjectCode) {
    const s = subjectOrThrow(subjectCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    const rows = all('SELECT counselorId, linkedAt, unlinkedAt FROM counselor_subjects WHERE subjectId = ? ORDER BY id', s.id);
    const view = (r) => ({ counselorCode: codeOf(r.counselorId), linkedAt: r.linkedAt, unlinkedAt: r.unlinkedAt });
    return { subject: { code: s.code }, linked: rows.filter((r) => r.unlinkedAt === null).map(view), former: rows.filter((r) => r.unlinkedAt !== null).map(view) };
  }
  function setDisclosure(actor, subjectCode, value) {
    const s = subjectOrThrow(subjectCode);
    if (!s || !canManageSubject(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    tx(db, () => { run('UPDATE users SET resultDisclosure = ? WHERE id = ?', value ? 1 : 0, s.id); audit(actor.code, `disclosure.${value ? 'on' : 'off'}`, s.code, isAdmin(actor) ? 'admin' : 'designer'); });
    return { code: s.code, resultDisclosure: Boolean(value) };
  }
  /** admin only: hand a subject to a designer (or to nobody: null = managed by the admin, settings come from SYSTEM). Records, links and history stay as they are. */
  function setOwnerDesigner(actor, subjectCode, designerCode) {
    const s = subjectOrThrow(subjectCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    let owner = null;
    if (designerCode !== null && designerCode !== undefined) {
      const d = userByCode(designerCode);
      if (!d || !d.roles.includes('designer') || d.status === 'disabled') fail(422, 'bad_owner', '담당 설계자를 찾을 수 없어요');
      owner = d.id;
    }
    tx(db, () => { run('UPDATE users SET ownerDesignerId = ? WHERE id = ?', owner, s.id); audit(actor.code, 'subject.designer.set', `${s.code}>${owner === null ? '-' : designerCode}`, 'admin'); });
    return { code: s.code, ownerDesignerCode: owner === null ? null : designerCode };
  }

  // ------------------------------------------------------------ settings versions
  const ownerKey = (type, id) => `${type}:${id}`;
  const SYSTEM_OWNER = 0;
  const authorOf = (ownerType, ownerId, version) => one("SELECT actor FROM audit_log WHERE action = 'settings.create' AND target = ? ORDER BY id LIMIT 1", `${ownerType === 'SYSTEM' ? 'SYSTEM' : codeOf(ownerId)}#${version}`)?.actor ?? null; // an account CODE (never a login id)
  const versionView = (row, active) => ({ version: row.version, savedAt: row.savedAt, note: row.note, active: row.version === active, authorCode: authorOf(row.ownerType, row.ownerId, row.version) });
  const activeVersionOf = (type, id) => one('SELECT version FROM settings_active WHERE ownerKey = ?', ownerKey(type, id))?.version ?? null;

  function createVersion(actor, ownerType, ownerId, { document, note = '' }) {
    const parsed = parseSettingsJson(JSON.stringify(document ?? null));
    if (!parsed.settings) fail(422, 'bad_settings', parsed.errors.join(' / '));
    return tx(db, () => {
      const version = (one('SELECT MAX(version) AS v FROM settings_versions WHERE ownerType = ? AND ownerId = ?', ownerType, ownerId).v ?? 0) + 1;
      const savedAt = at();
      const doc = { ...parsed.settings, settingsVersion: version, savedAt, note };
      run('INSERT INTO settings_versions(ownerType, ownerId, version, document, savedAt, note) VALUES (?,?,?,?,?,?)', ownerType, ownerId, version, JSON.stringify(doc), savedAt, note);
      audit(actor.code, 'settings.create', `${ownerType === 'SYSTEM' ? 'SYSTEM' : codeOf(ownerId)}#${version}`, ownerType === 'SYSTEM' ? 'admin' : 'designer');
      return { version, savedAt, note, warnings: parsed.warnings };
    });
  }
  function activateVersion(actor, ownerType, ownerId, version) {
    return tx(db, () => {
      if (!one('SELECT 1 AS x FROM settings_versions WHERE ownerType = ? AND ownerId = ? AND version = ?', ownerType, ownerId, version)) fail(404, 'not_found');
      run('INSERT INTO settings_active(ownerKey, version) VALUES (?,?) ON CONFLICT(ownerKey) DO UPDATE SET version = excluded.version', ownerKey(ownerType, ownerId), version);
      audit(actor.code, 'settings.activate', `${ownerType === 'SYSTEM' ? 'SYSTEM' : codeOf(ownerId)}#${version}`, ownerType === 'SYSTEM' ? 'admin' : 'designer');
      return { version, active: true };
    });
  }
  function listVersions(ownerType, ownerId) {
    const active = activeVersionOf(ownerType, ownerId);
    return all('SELECT ownerType, ownerId, version, savedAt, note FROM settings_versions WHERE ownerType = ? AND ownerId = ? ORDER BY version', ownerType, ownerId).map((r) => versionView(r, active));
  }
  function getVersion(ownerType, ownerId, version) {
    const row = one('SELECT * FROM settings_versions WHERE ownerType = ? AND ownerId = ? AND version = ?', ownerType, ownerId, version);
    if (!row) return null;
    return { ...versionView(row, activeVersionOf(ownerType, ownerId)), document: JSON.parse(row.document) };
  }
  const activeDoc = (ownerType, ownerId) => { const v = activeVersionOf(ownerType, ownerId); return v === null ? null : { ownerId: ownerType === 'SYSTEM' ? null : ownerId, version: v, document: getVersion(ownerType, ownerId, v).document }; };

  /** Settings that apply to a subject: owner designer's ACTIVE -> SYSTEM ACTIVE -> built-in config. `requested` = { owner: 'designer'|'system', version }. */
  function settingsFor(subject, requested = null) {
    const designerActive = subject.ownerDesignerId ? activeDoc('DESIGNER', subject.ownerDesignerId) : null;
    const systemActive = activeDoc('SYSTEM', SYSTEM_OWNER);
    let req = null;
    if (requested?.version !== undefined && requested.version !== null) {
      const owner = requested.owner === 'system' ? 'SYSTEM' : 'DESIGNER';
      const ownerId = owner === 'SYSTEM' ? SYSTEM_OWNER : subject.ownerDesignerId; // only the subject's owner designer or SYSTEM
      const v = ownerId === null || ownerId === undefined ? null : getVersion(owner, ownerId, requested.version);
      if (!v) fail(404, 'version_not_found', '그 설정 버전을 볼 수 없어요');
      req = { ownerType: owner, ownerId: owner === 'SYSTEM' ? null : ownerId, version: v.version, document: v.document, isActive: v.active };
    }
    return resolveSettings({ designerActive, systemActive, requested: req });
  }
  const publicSettingsUsed = (used) => ({ ...used, ownerId: used.ownerType === 'DESIGNER' ? codeOf(used.ownerId) : null }); // designer CODE, never the internal id

  // ------------------------------------------------------------ records
  function uploadRecord(user, input) {
    const raw = input?.record;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(422, 'bad_record', 'record가 필요해요');
    const mode = raw.mode ?? REGULAR_MODE;
    if (!RECORD_MODES.includes(mode)) fail(422, 'bad_record', `record.mode must be one of ${RECORD_MODES.join(', ')}`);
    const subjectRole = user.roles.includes('subject');
    const staff = isAdmin(user) || user.roles.includes('designer');
    if (mode === REGULAR_MODE && !subjectRole) fail(403, 'mode_not_allowed', '정규 기록은 참가자 계정만 올릴 수 있어요');
    if (mode !== REGULAR_MODE && !staff) fail(403, 'mode_not_allowed', '테스트·시연·점검 모드 기록은 로그인한 설계자·관리자만 올릴 수 있어요');
    if (typeof raw.id !== 'string' || raw.id === '') fail(422, 'bad_record', 'record.id(기기에서 만든 기록 번호)가 필요해요');
    let record;
    try { record = normalizeRecord({ ...raw, userId: user.code }); } catch (e) { fail(422, 'bad_record', e.message); }
    const contentHash = canonicalHash(record);
    return tx(db, () => {
      const prev = one('SELECT * FROM records WHERE subjectId = ? AND clientRecordId = ?', user.id, record.id);
      if (prev) {
        if (prev.contentHash !== contentHash) fail(409, 'record_conflict', '같은 기록 번호에 다른 내용이 이미 있어요');
        return { status: 200, body: { stored: false, clientRecordId: record.id, contentHash, uploadedAt: prev.uploadedAt } };
      }
      const under = publicSettingsUsed(settingsFor(user).settingsUsed);
      const uploadedAt = at();
      run('INSERT INTO records(subjectId, clientRecordId, contentHash, mode, raw, uploadedAt, uploadedUnderSettings) VALUES (?,?,?,?,?,?,?)', user.id, record.id, contentHash, record.mode ?? null, JSON.stringify(record), uploadedAt, JSON.stringify(under));
      return { status: 201, body: { stored: true, clientRecordId: record.id, contentHash, uploadedAt } };
    });
  }
  const canonicalHash = (record) => tokenHash(canonicalJson(record)); // HMAC of the canonical text
  function resultsOf(record, document) {
    try {
      const units = retagRecord(record, document).units;
      const r = evaluateWithSettings(document, record.activityId, units);
      return { activityScore: r.activityScore, values: r.values, indicators: r.indicators, elements: r.elements };
    } catch { return { error: 'unscorable' }; }
  }
  function recordsOf(subject, requested = null) {
    const { document, settingsUsed } = settingsFor(subject, requested);
    const rows = all('SELECT * FROM records WHERE subjectId = ? ORDER BY id', subject.id);
    return {
      settingsUsed: publicSettingsUsed(settingsUsed),
      records: rows.map((r) => { const record = JSON.parse(r.raw); return { clientRecordId: r.clientRecordId, mode: r.mode, uploadedAt: r.uploadedAt, uploadedUnderSettings: JSON.parse(r.uploadedUnderSettings), record, results: resultsOf(record, document) }; }),
    };
  }
  function readSubjectRecords(actor, code, requested) {
    const s = subjectOrThrow(code);
    if (!s || !canReadSubject(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    audit(actor.code, 'records.read', s.code, accessVia(actor, s));
    return { subject: subjectView(s), ...recordsOf(s, requested) };
  }
  /** B2a: the raw records of a subject, one page at a time (`after` = the last row id of the previous page). No scores: the client computes them (src/report/buildReport.js). */
  function readRawRecords(actor, code, { limit = 100, after = 0 } = {}) {
    const s = subjectOrThrow(code);
    if (!s || !canReadSubject(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    if (after === 0) audit(actor.code, 'records.read', s.code, accessVia(actor, s)); // once per full read, not once per page
    const rows = all('SELECT id, clientRecordId, uploadedAt, uploadedUnderSettings, raw FROM records WHERE subjectId = ? AND id > ? ORDER BY id LIMIT ?', s.id, after, limit + 1);
    const page = rows.slice(0, limit);
    return {
      subject: { code: s.code }, total: recordStats(s).recordCount,
      records: page.map((r) => ({ clientRecordId: r.clientRecordId, uploadedAt: r.uploadedAt, uploadedUnderSettings: JSON.parse(r.uploadedUnderSettings), record: JSON.parse(r.raw) })),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }
  /** B2a: the settings of a subject for a counselor: the one in force now, the versions the subject's records were uploaded under, and the document of the selected one. */
  function readSubjectSettings(actor, code, requested = null) {
    const s = subjectOrThrow(code);
    if (!s || !canReadSubject(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    audit(actor.code, 'settings.read', s.code, accessVia(actor, s));
    const selected = settingsFor(s, requested);
    const used = all('SELECT uploadedUnderSettings AS u, COUNT(*) AS n FROM records WHERE subjectId = ? GROUP BY uploadedUnderSettings ORDER BY MIN(id)', s.id).map((r) => ({ ...JSON.parse(r.u), records: r.n }));
    return { subject: { code: s.code }, active: publicSettingsUsed(settingsFor(s).settingsUsed), used, selected: { settingsUsed: publicSettingsUsed(selected.settingsUsed), document: selected.document } };
  }
  /** The subject's own raw records (no scores), for local history / allocation. Not tied to resultDisclosure. */
  function myRecords(user) {
    if (!user.roles.includes('subject')) fail(403, 'forbidden', '참가자만 볼 수 있어요');
    return { subject: { code: user.code }, records: all('SELECT clientRecordId, uploadedAt, raw FROM records WHERE subjectId = ? ORDER BY id', user.id).map((r) => ({ clientRecordId: r.clientRecordId, uploadedAt: r.uploadedAt, record: JSON.parse(r.raw) })) };
  }
  /** The settings that apply to this subject (document + settingsUsed). */
  function mySettings(user) {
    if (!user.roles.includes('subject')) fail(403, 'forbidden', '참가자만 볼 수 있어요');
    const { document, settingsUsed } = settingsFor(user);
    return { settingsUsed: publicSettingsUsed(settingsUsed), document };
  }

  // ------------------------------------------------------------ notes (append-only)
  const ENTRY_TYPES = ['note', 'exclusion', 'exclusion_revoked'];
  const noteView = (n) => ({ id: n.id, subjectCode: codeOf(n.subjectId), counselorCode: codeOf(n.counselorId), entryType: n.entryType ?? 'note', text: n.text, recordId: n.recordRef ?? null, reason: n.reason ?? null, createdAt: n.createdAt, correctionOf: n.correctionOf });
  /** Record ids that are excluded RIGHT NOW according to a list of entries (oldest first): the last exclusion / revocation of a record decides. */
  const excludedNow = (entries) => { const m = new Map(); for (const e of entries) if (e.recordRef && (e.entryType === 'exclusion' || e.entryType === 'exclusion_revoked')) m.set(e.recordRef, e.entryType === 'exclusion'); return [...m].filter(([, v]) => v).map(([k]) => k); };
  /**
   * Append one entry to the counselor log. Entries are never changed or deleted (triggers); stored records are never touched.
   *   note               { text }
   *   exclusion          { recordId, reason }   marks ONE session record as left out of the counselor's report
   *   exclusion_revoked  { recordId, reason? }  a NEW entry that undoes the latest exclusion of that record
   */
  function addNote(actor, code, text, correctionOf = null, { entryType = 'note', recordId = null, reason = null } = {}) {
    const s = subjectOrThrow(code);
    if (!s || !actor.roles.includes('counselor') || !activeLink(actor.id, s.id)) fail(403, 'forbidden', '권한이 없어요');
    if (!ENTRY_TYPES.includes(entryType)) fail(422, 'bad_entry', '알 수 없는 종류예요');
    const trimmed = typeof text === 'string' ? text.trim() : '';
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (entryType === 'note' && trimmed === '') fail(422, 'bad_entry', '메모 내용이 필요해요');
    if (entryType !== 'note') {
      if (typeof recordId !== 'string' || recordId === '') fail(422, 'bad_entry', '기록 번호가 필요해요');
      if (entryType === 'exclusion' && why === '') fail(422, 'reason_required', '제외 사유가 필요해요');
    }
    return tx(db, () => {
      let ref = null;
      if (entryType !== 'note') {
        const row = one('SELECT raw FROM records WHERE subjectId = ? AND clientRecordId = ?', s.id, recordId);
        if (!row) fail(404, 'record_not_found', '그 기록을 찾을 수 없어요');
        if (JSON.parse(row.raw).kind !== 'session') fail(422, 'not_a_session', '세션 기록만 제외할 수 있어요');
        ref = recordId;
        const now = excludedNow(all('SELECT * FROM counselor_notes WHERE subjectId = ? ORDER BY id', s.id)).includes(ref); // the LATEST entry of ANY author decides
        if (entryType === 'exclusion' && now) fail(409, 'already_excluded', '이미 제외된 기록이에요');
        if (entryType === 'exclusion_revoked' && !now) fail(409, 'not_excluded', '제외되어 있지 않은 기록이에요');
      }
      const body = entryType === 'note' ? trimmed : (why || '(사유 없음)');
      const info = run('INSERT INTO counselor_notes(subjectId, counselorId, text, createdAt, correctionOf, entryType, recordRef, reason) VALUES (?,?,?,?,?,?,?,?)', s.id, actor.id, body, at(), correctionOf, entryType, ref, entryType === 'note' ? null : why || null);
      audit(actor.code, correctionOf ? 'note.correct' : (entryType === 'note' ? 'note.add' : entryType === 'exclusion' ? 'exclusion.add' : 'exclusion.revoke'), s.code, 'counselor');
      return noteView(one('SELECT * FROM counselor_notes WHERE id = ?', Number(info.lastInsertRowid)));
    });
  }
  function correctNote(actor, noteId, text) {
    const n = one('SELECT * FROM counselor_notes WHERE id = ?', noteId);
    if (!n || n.counselorId !== actor.id) fail(403, 'forbidden', '권한이 없어요'); // only the author corrects, and only while still linked (addNote checks)
    if ((n.entryType ?? 'note') !== 'note') fail(422, 'bad_entry', '제외 표시는 정정하지 않고 취소 항목을 새로 더해요');
    return addNote(actor, codeOf(n.subjectId), text, n.id);
  }
  function listNotes(actor, code) {
    const s = subjectOrThrow(code);
    if (!s) fail(403, 'forbidden', '권한이 없어요');
    if (!canReadSubject(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    // B2b: exclusion entries are shared with everyone who may read the subject (all linked counselors, the owning designer and admin, read-only for the latter);
    // ordinary notes stay as before: the author sees their own, admin sees all, a designer sees none.
    const rows = all('SELECT * FROM counselor_notes WHERE subjectId = ? ORDER BY id', s.id).filter((n) => isAdmin(actor) || (n.entryType ?? 'note') !== 'note' || n.counselorId === actor.id);
    audit(actor.code, 'notes.read', s.code, accessVia(actor, s));
    return rows.map(noteView);
  }
  /** Entries plus the record ids that are excluded now (what the counselor's report leaves out). */
  function readLog(actor, code) {
    const notes = listNotes(actor, code);
    return { notes, excludedRecordIds: excludedNow(notes.map((n) => ({ entryType: n.entryType, recordRef: n.recordId }))) };
  }

  // ------------------------------------------------------------ admin lists
  const userView = (u, forAdmin) => ({ code: u.code, roles: u.roles, status: u.status, ownerDesignerCode: u.ownerDesignerId ? codeOf(u.ownerDesignerId) : null, resultDisclosure: u.roles.includes('subject') ? u.resultDisclosure : undefined, createdAt: u.createdAt, ...(forAdmin ? { loginId: u.loginId } : {}) });
  const listUsers = () => all('SELECT * FROM users ORDER BY code').map(hydrate).map((u) => ({ ...userView(u, true), ...(u.roles.includes('subject') ? { profile: profileOf(u.id) } : {}) }));
  const me = (u) => ({ code: u.code, roles: u.roles, loginId: u.loginId, status: u.status, resultDisclosure: u.roles.includes('subject') ? u.resultDisclosure : undefined, ownerDesignerCode: u.ownerDesignerId ? codeOf(u.ownerDesignerId) : null, allowedModes: allowedModes(u) });
  const allowedModes = (u) => [...new Set([...(u.roles.includes('subject') ? ['regular'] : []), ...(isAdmin(u) || u.roles.includes('designer') ? ['test', 'demo', 'check'] : [])])];

  /** CLI: create or reset the first admin. Not reachable through HTTP. */
  function createAdmin({ loginId, password }) {
    const id = checkLoginId(loginId); if (!id.ok) throw new Error(id.error);
    const pw = checkPassword(password, id.loginId); if (!pw.ok) throw new Error(pw.error);
    return tx(db, () => {
      const existing = one('SELECT * FROM users WHERE loginId = ?', id.loginId);
      if (existing) {
        if (!rolesOf(existing.id).includes('admin')) throw new Error('이미 쓰는 아이디예요');
        run('UPDATE users SET passwordHash = ?, passwordChangedAt = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ?', hashPassword(password), at(), existing.id);
        run('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL', at(), existing.id);
        audit(existing.code, 'password.reset-cli', existing.code, 'admin');
        return { code: existing.code, created: false };
      }
      const code = nextCode('A');
      const info = run("INSERT INTO users(code, loginId, passwordHash, status, createdAt, passwordChangedAt) VALUES (?,?,?,?,?,?)", code, id.loginId, hashPassword(password), 'active', at(), at());
      run("INSERT INTO user_roles(userId, role) VALUES (?, 'admin')", Number(info.lastInsertRowid));
      audit(code, 'account.create-admin-cli', code, 'admin');
      return { code, created: true };
    });
  }

  return {
    audit, userByCode, userById, createUser, addRole, disableUser, issueResetCode, activate, resetPassword, login, userForSession, logout,
    listSubjects, readProfile, setProfile, readConsultations, saveConsultation, listPlanVersions, getPlanVersion, createPlanVersion, activatePlanVersion, readActivePlan, myPlan, link, unlink, setDisclosure, setOwnerDesigner, subjectOrThrow, canManageSubject, canReadSubject, createVersion, activateVersion, listVersions, getVersion, settingsFor,
    uploadRecord, listLinks, publicUsed: publicSettingsUsed, readSubjectRecords, readRawRecords, readSubjectSettings, readLog, myRecords, mySettings, enableUser, addNote, correctNote, listNotes, listUsers, userView, me, createAdmin, SYSTEM_OWNER,
  };
}
