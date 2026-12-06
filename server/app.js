// Fastify app: routes, auth hook, CSRF, rate limits, security headers. No CORS plugin (same origin only).
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { existsSync } from 'node:fs';
import { createServices, HttpError, SESSION_MS } from './services.js';
import { hstsEnabled, HSTS_VALUE, isDevMode } from './config.js';

export const COOKIE = 'audhat_sid';
export const CSRF_HEADER = 'x-audhat-csrf';
const CODE = { type: 'string', minLength: 3, maxLength: 16, pattern: '^[ADCS]-[0-9]{4,}$' };
const str = (max, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const body = (properties, required = Object.keys(properties)) => ({ body: { type: 'object', additionalProperties: false, properties, required } });
const params = (properties) => ({ params: { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) } });

const CSP = ["default-src 'self'", "connect-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:", "style-src 'self' 'unsafe-inline'", "script-src 'self'", "worker-src 'self' blob:", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'"].join('; ');

/** TRUST_PROXY (default off): '1' / 'true' = trust the proxy in front (client IP from X-Forwarded-For, needed for the per-IP login limit behind a reverse proxy); a number = that many hops; anything else = a list of trusted addresses / CIDRs. */
export function trustProxyOf(env) {
  const v = String(env.TRUST_PROXY ?? env.AUDHAT_TRUST_PROXY ?? '').trim();
  if (v === '' || v === '0' || v.toLowerCase() === 'false') return false;
  if (v === '1' || v.toLowerCase() === 'true') return true;
  return /^[0-9]+$/.test(v) ? Number(v) : v.split(',').map((x) => x.trim()).filter(Boolean);
}

export function buildApp({ db, now = () => new Date(), env = process.env, staticDir = null, logger = false, ipLimit = { max: 30, windowMs: 10 * 60 * 1000 } } = {}) {
  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024, trustProxy: trustProxyOf(env), ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  const svc = createServices({ db, now });
  const secureCookie = !isDevMode(env); // Secure unless dev mode was asked for explicitly (a missing NODE_ENV is NOT dev mode)
  const hsts = hstsEnabled(env);
  app.register(cookie);

  // ---- security headers on every response
  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', CSP).header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'no-referrer');
    if (hsts) reply.header('Strict-Transport-Security', HSTS_VALUE);
    if (!req.url.startsWith('/assets/')) reply.header('Cache-Control', 'no-store');
  });

  // ---- CSRF: every state-changing request needs the custom header (a cross-site page cannot add it without a CORS preflight, and there is no CORS) AND a same-origin Origin
  const allowedOrigins = new Set((env.AUDHAT_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  app.addHook('onRequest', async (req, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const origin = req.headers.origin;
    const sameOrigin = !origin || allowedOrigins.has(origin) || (() => { try { return new URL(origin).host === new URL(`http://${req.headers.host}`).host; } catch { return false; } })();
    if (!sameOrigin || req.headers[CSRF_HEADER] !== '1') return reply.code(403).send({ error: 'csrf', message: '요청을 확인할 수 없어요' });
    return undefined;
  });

  // ---- per-IP rate limit for the code-guessing endpoints
  const hits = new Map();
  const limited = (req) => {
    const t = now().getTime(); const key = req.ip;
    const list = (hits.get(key) ?? []).filter((x) => t - x < ipLimit.windowMs);
    list.push(t); hits.set(key, list);
    return list.length > ipLimit.max;
  };
  const limit = async (req, reply) => { if (limited(req)) return reply.code(429).send({ error: 'rate_limited', message: '잠시 뒤에 다시 시도해 주세요' }); return undefined; };

  // ---- auth
  const auth = (roles = null) => async (req, reply) => {
    const user = svc.userForSession(req.cookies?.[COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthenticated', message: '로그인이 필요해요' });
    if (roles && !roles.some((r) => user.roles.includes(r))) return reply.code(403).send({ error: 'forbidden', message: '권한이 없어요' });
    req.user = user;
    return undefined;
  };
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: err.message });
    if (err.validation) return reply.code(422).send({ error: 'invalid_request', message: '요청 형식이 맞지 않아요' });
    if (err.statusCode === 413) return reply.code(413).send({ error: 'too_large', message: '요청이 너무 커요' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'bad_request', message: '요청을 처리할 수 없어요' });
    req.log.error(err);
    return reply.code(500).send({ error: 'server_error', message: '서버에서 문제가 생겼어요' }); // never the internal message or paths
  });
  app.setNotFoundHandler((req, reply) => {
    if (staticDir && req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'not_found', message: '없는 주소예요' });
  });

  const cookieOpts = () => ({ httpOnly: true, sameSite: 'strict', secure: secureCookie, path: '/', maxAge: SESSION_MS / 1000 });

  // ---- health check: no auth, no writes, nothing sensitive (one trivial read so a broken database shows up)
  app.get('/healthz', async (req, reply) => {
    try { db.prepare('SELECT 1 AS ok').get(); } catch { return reply.code(503).send({ ok: false }); }
    return { ok: true };
  });

  // ================================================================ auth routes
  app.post('/auth/login', { preHandler: limit, schema: body({ loginId: str(64), password: str(256) }) }, async (req, reply) => {
    const { token, user } = svc.login(req.body);
    reply.setCookie(COOKIE, token, cookieOpts());
    return svc.me(user);
  });
  app.post('/auth/logout', { preHandler: auth() }, async (req, reply) => {
    svc.logout(req.cookies[COOKIE], req.user);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });
  app.post('/auth/activate', { preHandler: limit, schema: body({ code: str(100), loginId: str(64), password: str(256) }) }, async (req) => svc.activate(req.body));
  app.post('/auth/reset', { preHandler: limit, schema: body({ code: str(100), password: str(256) }) }, async (req) => svc.resetPassword(req.body));
  app.get('/me', { preHandler: auth() }, async (req) => svc.me(req.user));

  // ================================================================ admin
  app.post('/users', { preHandler: auth(['admin']), schema: body({ roles: { type: 'array', items: str(20), minItems: 1, maxItems: 4 }, ownerDesignerCode: CODE }, ['roles']) }, async (req, reply) => reply.code(201).send(svc.createUser(req.user, req.body)));
  app.get('/users', { preHandler: auth(['admin']) }, async () => ({ users: svc.listUsers() }));
  app.post('/users/:code/disable', { preHandler: auth(['admin']), schema: params({ code: CODE }) }, async (req) => svc.disableUser(req.user, req.params.code));
  app.post('/users/:code/reset-code', { preHandler: auth(['admin']), schema: params({ code: CODE }) }, async (req) => svc.issueResetCode(req.user, req.params.code));
  app.post('/users/:code/enable', { preHandler: auth(['admin']), schema: params({ code: CODE }) }, async (req) => svc.enableUser(req.user, req.params.code));
  app.post('/users/:code/roles', { preHandler: auth(['admin']), schema: { ...params({ code: CODE }), ...body({ role: str(20) }) } }, async (req) => svc.addRole(req.user, req.params.code, req.body.role));
  app.put('/subjects/:code/disclosure', { preHandler: auth(['admin', 'designer']), schema: { ...params({ code: CODE }), ...body({ resultDisclosure: { type: 'boolean' } }) } }, async (req) => svc.setDisclosure(req.user, req.params.code, req.body.resultDisclosure));
  const linkBody = body({ counselorCode: CODE, subjectCode: CODE });
  app.post('/links/counselor-subject', { preHandler: auth(['admin']), schema: linkBody }, async (req, reply) => reply.code(201).send(svc.link(req.user, req.body.counselorCode, req.body.subjectCode)));
  app.delete('/links/counselor-subject', { preHandler: auth(['admin']), schema: linkBody }, async (req) => svc.unlink(req.user, req.body.counselorCode, req.body.subjectCode));

  // ---- settings: SYSTEM (admin)
  const versionParam = params({ v: { type: 'string', pattern: '^[0-9]{1,9}$' } });
  const settingsBody = body({ document: { type: 'object' }, note: str(500, 0) }, ['document']);
  app.get('/settings/system/versions', { preHandler: auth(['admin']) }, async () => ({ versions: svc.listVersions('SYSTEM', svc.SYSTEM_OWNER) }));
  app.post('/settings/system/versions', { preHandler: auth(['admin']), schema: settingsBody }, async (req, reply) => reply.code(201).send(svc.createVersion(req.user, 'SYSTEM', svc.SYSTEM_OWNER, req.body)));
  app.get('/settings/system/versions/:v', { preHandler: auth(['admin']), schema: versionParam }, async (req) => svc.getVersion('SYSTEM', svc.SYSTEM_OWNER, Number(req.params.v)) ?? notFound());
  app.post('/settings/system/versions/:v/activate', { preHandler: auth(['admin']), schema: versionParam }, async (req) => svc.activateVersion(req.user, 'SYSTEM', svc.SYSTEM_OWNER, Number(req.params.v)));
  // ---- settings: DESIGNER (own versions only)
  app.get('/settings/versions', { preHandler: auth(['designer']) }, async (req) => ({ versions: svc.listVersions('DESIGNER', req.user.id) }));
  app.post('/settings/versions', { preHandler: auth(['designer']), schema: settingsBody }, async (req, reply) => reply.code(201).send(svc.createVersion(req.user, 'DESIGNER', req.user.id, req.body)));
  app.get('/settings/versions/:v', { preHandler: auth(['designer']), schema: versionParam }, async (req) => svc.getVersion('DESIGNER', req.user.id, Number(req.params.v)) ?? notFound());
  app.post('/settings/versions/:v/activate', { preHandler: auth(['designer']), schema: versionParam }, async (req) => svc.activateVersion(req.user, 'DESIGNER', req.user.id, Number(req.params.v)));
  // ---- the settings that apply to the logged-in user (a subject: the owner designer's -> SYSTEM -> config)
  app.get('/settings/resolved', { preHandler: auth() }, async (req) => {
    const subject = req.user.roles.includes('subject') ? req.user : { ownerDesignerId: req.user.roles.includes('designer') ? req.user.id : null };
    const { document, settingsUsed } = svc.settingsFor(subject);
    return { settingsUsed: svc.publicUsed(settingsUsed), document };
  });

  // ================================================================ subjects, records, notes
  app.post('/subjects', { preHandler: auth(['admin', 'designer']), schema: body({ ownerDesignerCode: CODE }, []) }, async (req, reply) => reply.code(201).send(svc.createUser(req.user, { roles: ['subject'], ownerDesignerCode: req.body?.ownerDesignerCode })));
  app.post('/subjects/:code/reset-code', { preHandler: auth(['admin', 'designer']), schema: params({ code: CODE }) }, async (req) => {
    const s = svc.subjectOrThrow(req.params.code);
    if (!s || !svc.canManageSubject(req.user, s)) throw new HttpError(403, 'forbidden', '권한이 없어요');
    return svc.issueResetCode(req.user, req.params.code);
  });
  app.post('/subjects/:code/counselors', { preHandler: auth(['admin', 'designer']), schema: { ...params({ code: CODE }), ...body({ counselorCode: CODE }) } }, async (req, reply) => reply.code(201).send(svc.link(req.user, req.body.counselorCode, req.params.code)));
  app.delete('/subjects/:code/counselors', { preHandler: auth(['admin', 'designer']), schema: { ...params({ code: CODE }), ...body({ counselorCode: CODE }) } }, async (req) => svc.unlink(req.user, req.body.counselorCode, req.params.code));
  app.get('/subjects', { preHandler: auth(['admin', 'designer', 'counselor']) }, async (req) => ({ subjects: svc.listSubjects(req.user) }));
  app.get('/subjects/:code/records', { preHandler: auth(['admin', 'designer', 'counselor']), schema: { ...params({ code: CODE }), querystring: { type: 'object', additionalProperties: false, properties: { settingsVersion: { type: 'string', pattern: '^[0-9]{1,9}$' }, settingsOwner: { type: 'string', enum: ['designer', 'system'] } } } } },
    async (req) => svc.readSubjectRecords(req.user, req.params.code, req.query.settingsVersion ? { version: Number(req.query.settingsVersion), owner: req.query.settingsOwner ?? 'designer' } : null));
  app.get('/subjects/:code/raw-records', { preHandler: auth(['admin', 'designer', 'counselor']), schema: { ...params({ code: CODE }), querystring: { type: 'object', additionalProperties: false, properties: { limit: { type: 'string', pattern: '^[0-9]{1,3}$' }, after: { type: 'string', pattern: '^[0-9]{1,12}$' } } } } },
    async (req) => svc.readRawRecords(req.user, req.params.code, { limit: Math.min(200, Math.max(1, Number(req.query.limit ?? 100))), after: Number(req.query.after ?? 0) }));
  app.get('/subjects/:code/settings', { preHandler: auth(['admin', 'designer', 'counselor']), schema: { ...params({ code: CODE }), querystring: { type: 'object', additionalProperties: false, properties: { version: { type: 'string', pattern: '^[0-9]{1,9}$' }, owner: { type: 'string', enum: ['designer', 'system'] } } } } },
    async (req) => svc.readSubjectSettings(req.user, req.params.code, req.query.version ? { version: Number(req.query.version), owner: req.query.owner ?? 'designer' } : null));
  app.get('/subjects/:code/counselors', { preHandler: auth(['admin', 'designer']), schema: params({ code: CODE }) }, async (req) => svc.listLinks(req.user, req.params.code));
  app.get('/subjects/:code/notes', { preHandler: auth(['admin', 'designer', 'counselor']), schema: params({ code: CODE }) }, async (req) => svc.readLog(req.user, req.params.code));
  app.post('/subjects/:code/notes', { preHandler: auth(['counselor']), schema: { ...params({ code: CODE }), ...body({ text: str(5000, 0), entryType: { type: 'string', enum: ['note', 'exclusion', 'exclusion_revoked'] }, recordId: str(200, 0), reason: str(1000, 0) }, []) } },
    async (req, reply) => reply.code(201).send(svc.addNote(req.user, req.params.code, req.body.text, null, { entryType: req.body.entryType ?? 'note', recordId: req.body.recordId ?? null, reason: req.body.reason ?? null })));
  app.post('/notes/:id/correct', { preHandler: auth(['counselor']), schema: { ...params({ id: { type: 'string', pattern: '^[0-9]{1,9}$' } }), ...body({ text: str(5000) }) } }, async (req, reply) => reply.code(201).send(svc.correctNote(req.user, Number(req.params.id), req.body.text)));
  app.post('/records', { preHandler: auth(), schema: body({ record: { type: 'object' } }) }, async (req, reply) => { const r = svc.uploadRecord(req.user, req.body); return reply.code(r.status).send(r.body); });
  app.get('/my/records', { preHandler: auth(['subject']) }, async (req) => svc.myRecords(req.user));
  app.get('/my/settings', { preHandler: auth(['subject']) }, async (req) => svc.mySettings(req.user));

  const notFound = () => { throw new HttpError(404, 'not_found', '없는 항목이에요'); };

  if (staticDir && existsSync(staticDir)) {
    app.register(import('@fastify/static'), { root: staticDir, wildcard: false, index: ['index.html'] });
  }
  return { app, svc };
}
