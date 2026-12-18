// SQL for the first admin account on Cloudflare D1 (the counterpart of `npm run server:create-admin` for a SQLite file).
// The password never leaves this process: only its scrypt hash is written into the SQL. Same statements as createAdmin() in server/services.js
// (tests/d1/adminSql.test.js checks that both give the same rows and that the new admin can log in to the Worker).
import { checkLoginId, checkPassword, hashPassword } from '../../server/security.js';

const lit = (v) => (v === null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const codeSql = "('A-' || printf('%04d', (SELECT n FROM code_counters WHERE prefix = 'A')))";

/** `mode`: 'create' (new admin) or 'reset' (new password for an existing admin). Returns the SQL text. */
export function buildAdminSql({ loginId, password, mode = 'create', now = new Date() }) {
  const id = checkLoginId(loginId); if (!id.ok) throw new Error(id.error);
  const pw = checkPassword(password, id.loginId); if (!pw.ok) throw new Error(pw.error);
  const hash = hashPassword(password);
  const at = lit(now.toISOString());
  const head = '-- AUDHAT first admin for D1. Contains a password HASH (not the password). Run it once, then delete this file.\n';
  if (mode === 'reset') {
    const who = `(SELECT id FROM users WHERE loginId = ${lit(id.loginId)} AND id IN (SELECT userId FROM user_roles WHERE role = 'admin'))`;
    return `${head}UPDATE users SET passwordHash = ${lit(hash)}, passwordChangedAt = ${at}, failedAttempts = 0, lockedUntil = NULL WHERE id = ${who};\n`
      + `UPDATE sessions SET revokedAt = ${at} WHERE userId = ${who} AND revokedAt IS NULL;\n`
      + `INSERT INTO audit_log(actor, action, target, at, role) SELECT code, 'password.reset-cli', code, ${at}, 'admin' FROM users WHERE id = ${who};\n`;
  }
  return `${head}INSERT INTO code_counters(prefix, n) VALUES ('A', 1) ON CONFLICT(prefix) DO UPDATE SET n = n + 1;\n`
    + `INSERT INTO users(code, loginId, passwordHash, status, createdAt, passwordChangedAt) VALUES (${codeSql}, ${lit(id.loginId)}, ${lit(hash)}, 'active', ${at}, ${at});\n`
    + `INSERT INTO user_roles(userId, role) VALUES ((SELECT id FROM users WHERE code = ${codeSql}), 'admin');\n`
    + `INSERT INTO audit_log(actor, action, target, at, role) VALUES (${codeSql}, 'account.create-admin-cli', ${codeSql}, ${at}, 'admin');\n`;
}
