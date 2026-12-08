// THROWAWAY spike worker. Not production code.
import { Hono } from 'hono';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import Ajv from 'ajv';
import validateStandalone from './validateDoc.js';

const app = new Hono();
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const now = () => performance.now();

app.get('/healthz', (c) => c.json({ ok: true }));

// ---------------------------------------------------------------- (a) password hashing
async function pbkdf2(pw, saltBytes, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iter }, key, 256));
}
app.get('/spike/hash', async (c) => {
  const out = {};
  const salt = randomBytes(16);
  let t = now();
  try { const h = scryptSync('pw-example', salt, 32, { N: 16384, r: 8, p: 1 }); const h2 = scryptSync('pw-example', salt, 32, { N: 16384, r: 8, p: 1 }); out.scrypt = { ok: timingSafeEqual(h, h2), msFor2: +(now() - t).toFixed(1) }; }
  catch (e) { out.scrypt = { error: String(e.message || e) }; }
  for (const iter of [100000, 210000, 600000]) {
    t = now();
    try { const h = await pbkdf2('pw-example', salt, iter); const h2 = await pbkdf2('pw-example', salt, iter); out['pbkdf2_' + iter] = { ok: hex(h) === hex(h2), msFor2: +(now() - t).toFixed(1) }; }
    catch (e) { out['pbkdf2_' + iter] = { error: String(e.message || e) }; }
  }
  return c.json(out);
});
// HMAC-SHA256 (tokenHash replacement) check
app.get('/spike/hmac', async (c) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('p'.repeat(32)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('token')));
  return c.json({ hmac: hex(sig) });
});

// ---------------------------------------------------------------- (b) transaction -> batch()
// createVersion: MAX+1, version number inside the stored document, audit row naming the SAME version, all-or-nothing.
app.post('/spike/version', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const savedAt = new Date().toISOString();
  const owner = ['DESIGNER', 7];
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await db.batch([
        db.prepare(`INSERT INTO settings_versions(ownerType, ownerId, version, document, savedAt, note)
                    SELECT ?1, ?2, COALESCE(MAX(version),0)+1, json_set(?3, '$.settingsVersion', COALESCE(MAX(version),0)+1, '$.savedAt', ?4), ?4, ?5
                    FROM settings_versions WHERE ownerType = ?1 AND ownerId = ?2`).bind(owner[0], owner[1], JSON.stringify(body.document), savedAt, body.note ?? ''),
        db.prepare(`INSERT INTO audit_log(actor, action, target)
                    SELECT 'D-0001', 'settings.create', ?1 || '#' || MAX(version) FROM settings_versions WHERE ownerType = ?2 AND ownerId = ?3`).bind('D-0007', owner[0], owner[1]),
        db.prepare('SELECT MAX(version) AS version FROM settings_versions WHERE ownerType = ? AND ownerId = ?').bind(owner[0], owner[1]),
      ]);
      return c.json({ version: res[2].results[0].version, attempt });
    } catch (e) {
      if (!/UNIQUE|PRIMARY|constraint/i.test(String(e.message))) return c.json({ error: String(e.message) }, 500);
    }
  }
  return c.json({ error: 'retries exhausted' }, 503);
});
// idempotent record upload: ON CONFLICT DO NOTHING, then compare hash
app.post('/spike/record', async (c) => {
  const db = c.env.DB; const b = await c.req.json();
  const ins = await db.prepare('INSERT INTO records(subjectId, clientRecordId, contentHash, raw) VALUES (?,?,?,?) ON CONFLICT(subjectId, clientRecordId) DO NOTHING').bind(1, b.id, b.hash, b.raw).run();
  if (ins.meta.changes === 1) return c.json({ status: 201 }, 201);
  const prev = await db.prepare('SELECT contentHash FROM records WHERE subjectId = 1 AND clientRecordId = ?').bind(b.id).first();
  return prev.contentHash === b.hash ? c.json({ status: 200 }) : c.json({ error: 'record_conflict' }, 409);
});
// batch atomicity: second statement violates append-only trigger -> first insert must roll back
app.get('/spike/rollback', async (c) => {
  const db = c.env.DB;
  const before = (await db.prepare('SELECT COUNT(*) AS n FROM audit_log').first()).n;
  let error = null;
  try {
    await db.batch([
      db.prepare("INSERT INTO audit_log(actor, action, target) VALUES ('x','rollback-test','x')"),
      db.prepare("UPDATE audit_log SET actor = 'hack' WHERE id = 1"),
    ]);
  } catch (e) { error = String(e.message); }
  const after = (await db.prepare('SELECT COUNT(*) AS n FROM audit_log').first()).n;
  return c.json({ before, after, rolledBack: before === after, error });
});
app.get('/spike/size', async (c) => { // large single-row insert (stmt size with bound param)
  const db = c.env.DB; const kb = Number(c.req.query('kb') ?? 150);
  try {
    await db.prepare('INSERT INTO records(subjectId, clientRecordId, contentHash, raw) VALUES (?,?,?,?)').bind(2, 'big-' + kb + '-' + Date.now(), 'h', 'x'.repeat(kb * 1024)).run();
    return c.json({ kb, ok: true });
  } catch (e) { return c.json({ kb, ok: false, error: String(e.message) }); }
});

// ---------------------------------------------------------------- (c) JSON schema validation without eval
app.post('/spike/validate', async (c) => {
  const doc = await c.req.json();
  const out = {};
  const ok = validateStandalone(doc); out.standalone = { valid: ok, errors: ok ? [] : validateStandalone.errors.map((e) => e.instancePath + ' ' + e.message) };
  try { out.newFunction = new Function('return 1+1')(); } catch (e) { out.newFunction = 'blocked: ' + e.message; }
  try { const ajv = new Ajv(); ajv.compile({ type: 'object' }); out.runtimeAjvCompile = 'works'; } catch (e) { out.runtimeAjvCompile = 'blocked: ' + String(e.message).slice(0, 80); }
  const t = now(); for (let i = 0; i < 10000; i++) validateStandalone(doc); out.standaloneMsFor10000 = +(now() - t).toFixed(1);
  return c.json(out);
});

// ---------------------------------------------------------------- (d) everything else -> static assets
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
