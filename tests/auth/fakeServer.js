// A tiny in-memory stand-in for the AUDHAT server, for client tests (the real server is tested in tests/server). fetch-shaped.
export function createFakeServer({ users = {}, records = [], settings = null } = {}) {
  const state = { users: { ...users }, cookie: null, calls: [], records: [...records], versions: [], active: null, settings, down: false, uploadStatus: 201 };
  const res = (status, body = {}) => ({ status, json: async () => body });
  const json = (b) => (b ? JSON.parse(b) : undefined);
  async function fetchFn(url, init = {}) {
    if (state.down) throw new TypeError('Failed to fetch');
    const method = init.method ?? 'GET'; const body = json(init.body);
    state.calls.push({ method, url, body });
    const me = state.cookie ? state.users[state.cookie] : null;
    const need = () => (me ? null : res(401, { error: 'unauthorized' }));
    if (url === '/me') return need() ?? res(200, me);
    if (url === '/auth/login') {
      const u = Object.values(state.users).find((x) => x.loginId === String(body.loginId).trim().toLowerCase() && x.password === body.password);
      if (state.lockout) return res(429, { error: 'too_many' });
      if (!u) return res(401, { error: 'bad_login', message: '아이디 또는 비밀번호가 맞지 않아요' });
      state.cookie = u.code; return res(200, { code: u.code, roles: u.roles, loginId: u.loginId });
    }
    if (url === '/auth/logout') { state.cookie = null; return res(200, { ok: true }); }
    if (url === '/auth/reset') return body.code === 'GOOD-RESET' ? res(200, { code: 'S-0001' }) : res(400, { error: 'invalid_code', message: '코드가 맞지 않거나 이미 썼거나 기간이 지났어요' });
    if (url === '/auth/activate') return body.code === 'GOOD-CODE' ? res(200, { ok: true }) : res(422, { error: 'bad_code', message: '활성화 코드를 확인해 주세요.' });
    if (url === '/my/settings') return need() ?? res(200, { settingsUsed: { ownerType: state.settings ? 'DESIGNER' : 'CONFIG', ownerId: state.settings ? 'D-0001' : null, version: state.settings?.settingsVersion ?? null, isActive: true }, document: state.settings });
    if (url === '/my/records') return need() ?? res(200, { subject: { code: me.code }, records: state.records.map((r) => ({ clientRecordId: r.id, uploadedAt: 'x', record: r })) });
    if (url === '/records') { if (!me) return res(401); if (state.uploadStatus === 201) state.records.push(body.record); return res(state.uploadStatus, {}); }
    if (url === '/subjects' && method === 'GET') return need() ?? res(200, { subjects: state.subjects ?? [] });
    if (url === '/subjects' && method === 'POST') { const code = `S-000${(state.subjects?.length ?? 0) + 1}`; (state.subjects ??= []).push({ code, status: 'invited', resultDisclosure: false, ownerDesignerCode: body?.ownerDesignerCode ?? null, settingsSource: { ownerType: 'CONFIG', version: null } }); return res(201, { code, activationCode: 'ONE-TIME-SUBJECT-CODE', expiresAt: '2026-12-10T00:00:00.000Z' }); }
    if (url === '/users' && method === 'GET') return need() ?? res(200, { users: Object.values(state.users).map((u) => ({ code: u.code, roles: u.roles, status: u.status ?? 'active', loginId: u.loginId })) });
    if (url === '/users' && method === 'POST') return res(201, { code: 'D-0002', activationCode: 'ONE-TIME-DESIGNER-CODE', expiresAt: '2026-12-10T00:00:00.000Z' });
    let m = /^\/(?:users|subjects)\/([A-Z]-\d+)\/reset-code$/.exec(url);
    if (m && method === 'POST') { const u = state.users[m[1]] ?? (state.subjects ?? []).find((x) => x.code === m[1]); const invited = (u?.status ?? 'active') === 'invited'; return res(200, { code: m[1], purpose: invited ? 'activation' : 'reset', ...(invited ? { activationCode: 'ONE-TIME-ACTIVATION-REISSUE' } : { resetCode: 'ONE-TIME-RESET-ISSUED' }), expiresAt: '2026-12-10T00:00:00.000Z' }); }
    m = /^\/subjects\/(S-\d+)\/designer$/.exec(url); if (m && method === 'PUT') { const s = state.subjects.find((x) => x.code === m[1]); s.ownerDesignerCode = body.designerCode; return res(200, { code: m[1], ownerDesignerCode: body.designerCode }); }
    m = /^\/users\/([A-Z]-\d+)\/(disable|enable)$/.exec(url); if (m) { state.users[m[1]] && (state.users[m[1]].status = m[2] === 'disable' ? 'disabled' : 'active'); return res(200, {}); }
    m = /^\/subjects\/(S-\d+)\/counselors$/.exec(url);
    if (m) {
      const links = (state.links ??= {}); const l = (links[m[1]] ??= { linked: [], former: [] });
      if (method === 'GET') return res(200, { subject: { code: m[1] }, ...l });
      if (method === 'POST') { l.linked.push({ counselorCode: body.counselorCode, linkedAt: '2026-12-03T00:00:00.000Z', unlinkedAt: null }); return res(201, { linked: true }); }
      if (method === 'DELETE') { const i = l.linked.findIndex((x) => x.counselorCode === body.counselorCode); if (i >= 0) l.former.push({ ...l.linked.splice(i, 1)[0], unlinkedAt: '2026-12-03T01:00:00.000Z' }); return res(200, { linked: false }); }
    }
    m = /^\/subjects\/(S-\d+)\/notes$/.exec(url); if (m && method === 'GET') return res(200, { notes: state.notes ?? [], excludedRecordIds: [] });
    m = /^\/subjects\/(S-\d+)\/disclosure$/.exec(url); if (m) { const s = state.subjects.find((x) => x.code === m[1]); s.resultDisclosure = body.resultDisclosure; return res(200, {}); }
    const base = /^\/settings(\/system)?\/versions/.exec(url);
    if (base) {
      const rest = url.slice(base[0].length);
      if (rest === '' && method === 'GET') return need() ?? res(200, { versions: state.versions.map((v) => ({ version: v.version, savedAt: v.savedAt, note: v.note, active: v.version === state.active })) });
      if (rest === '' && method === 'POST') { const version = state.versions.length + 1; state.versions.push({ version, savedAt: '2026-12-02T00:00:00.000Z', note: body.note ?? '', document: { ...body.document, settingsVersion: version } }); return res(201, { version, savedAt: 'x', note: body.note ?? '', warnings: [] }); }
      const act = /^\/(\d+)\/activate$/.exec(rest); if (act) { state.active = Number(act[1]); return res(200, { version: state.active, active: true }); }
      const one = /^\/(\d+)$/.exec(rest); if (one) { const v = state.versions.find((x) => x.version === Number(one[1])); return v ? res(200, { version: v.version, document: v.document, active: v.version === state.active }) : res(404); }
    }
    return res(404, { error: 'not_found' });
  }
  fetchFn.state = state;
  return fetchFn;
}
export const USERS = {
  'S-0001': { code: 'S-0001', roles: ['subject'], loginId: 'kid.one', password: 'correct-horse-1' },
  'D-0001': { code: 'D-0001', roles: ['designer'], loginId: 'des.one', password: 'correct-horse-1' },
  'A-0001': { code: 'A-0001', roles: ['admin'], loginId: 'admin.one', password: 'correct-horse-1' },
  'M-0001': { code: 'M-0001', roles: ['designer', 'counselor'], loginId: 'multi.one', password: 'correct-horse-1' },
  'C-0001': { code: 'C-0001', roles: ['counselor'], loginId: 'couns.one', password: 'correct-horse-1' },
};
