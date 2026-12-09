// The login session of this page: who is logged in, which storage / settings store the rest of the app uses, and what happens at login / logout.
// The app keeps ONE storage object and ONE designer-store object (these proxies); the manager switches what they point to.
//   not logged in / staff : the plain local storage (IndexedDB)
//   logged-in subject     : local storage + upload queue (createSyncedStorage); settings from GET /my/settings
//   designer / admin      : designer settings through the server settings-version API
import { setActiveDesigner } from '../designer/active.js';
import { setActivePlan } from '../designer/activePlan.js';
import { createApiClient, ApiNetworkError, createLocalKv, createPlanLoader, createServerDesignerStore, createServerPlanStore, createSettingsLoader, createSwitchableStorage, createSyncedStorage, exportRecords, exportToJson, messageOf } from '../storage/index.js';
import { routeFor } from './roles.js';

export const MESSAGES = Object.freeze({
  badLogin: '아이디 또는 비밀번호가 맞지 않아요.',
  offline: '서버에 연결할 수 없어요. 연결을 확인하고 다시 해 주세요.',
  expired: '로그인이 풀렸어요. 다시 로그인해 주세요. 보내지 못한 기록은 이 기기에 그대로 있어요.',
  tooMany: '시도가 너무 많아요. 잠시 뒤에 다시 해 주세요.',
});

export function createSessionManager({ fetchFn, local, localDesigner, kv = createLocalKv(), now, timers, onSessionLost = () => {}, apply = setActiveDesigner } = {}) {
  const api = createApiClient({ fetchFn, onUnauthorized: () => sessionLost() });
  let user = null; let synced = null; let loader = null; let serverDesigner = null; let designerScope = 'designer';
  const listeners = new Set();
  const emit = () => { for (const l of listeners) l(syncStatus()); };

  const current = () => synced ?? local;
  const storage = createSwitchableStorage(current);
  const designerStore = new Proxy({}, { get: (_o, name) => { const t = serverDesigner ?? localDesigner; const v = t[name]; return typeof v === 'function' ? (...a) => v.apply(t, a) : v; } });

  async function setUser(u) {
    user = u; synced = null; loader = null; serverDesigner = null; setActivePlan(null);
    if (u.roles.includes('subject')) {
      loader = createSettingsLoader({ api, kv, userCode: u.code, apply });
      await loader.load();
      try { await createPlanLoader({ api, kv, userCode: u.code }).load(); } catch { setActivePlan(null); } // the individual selection (nothing selected = the whole pool)
      synced = createSyncedStorage({ inner: local, api, userCode: u.code, kv, now, timers, stamp: () => loader.stamp() });
      synced.queue.onChange(emit);
      try { await synced.mergeFromServer(); } catch { /* offline: the local copy is what we have */ }
      try { await synced.queueUnsent(); } catch { /* ignore */ }
      synced.queue.resume().catch(() => {});
    } else if (u.roles.includes('designer') || u.roles.includes('admin')) {
      useDesignerScope(u.roles.includes('designer') ? 'designer' : 'system');
      try { apply(await serverDesigner.getActiveDesignerSettings()); } catch { apply(null); }
    }
    emit();
  }
  /** designer: own versions; admin: the SYSTEM versions (shared defaults). */
  function useDesignerScope(scope) {
    designerScope = scope === 'system' && user?.roles.includes('admin') ? 'system' : 'designer';
    serverDesigner = createServerDesignerStore({ api, scope: designerScope });
  }
  function sessionLost() {
    if (!user) return;
    synced?.queue.pause(); // the queue stays on this device (it is stored); it goes on after the next login
    user = null; synced = null; loader = null; serverDesigner = null; apply(null); setActivePlan(null); emit();
    onSessionLost(MESSAGES.expired);
  }

  const failure = (res) => (res.status === 429 ? MESSAGES.tooMany : null);
  return {
    api, storage, designerStore, useDesignerScope, planStore: createServerPlanStore({ api }),
    get user() { return user; },
    get designerScope() { return designerScope; },
    route: () => routeFor(user),
    /** At page start: is there a session cookie that still works? -> { user } | { user: null, offline? } */
    async restore() {
      try {
        const r = await api.get('/me', { anonymous: true });
        if (r.ok && Array.isArray(r.body?.roles)) { await setUser(r.body); return { user }; }
        return r.ok ? { user: null, offline: true } : { user: null }; // a page that is not the API (200 without a user) = no server behind this address
      } catch (e) { if (e instanceof ApiNetworkError) return { user: null, offline: true }; throw e; }
    },
    async login(loginId, password) {
      try {
        const r = await api.post('/auth/login', { loginId: String(loginId ?? '').trim(), password: String(password ?? '') }, { anonymous: true });
        if (r.ok && Array.isArray(r.body?.roles)) { await setUser(r.body); return { ok: true, user }; }
        if (r.ok) return { ok: false, message: MESSAGES.offline };
        return { ok: false, message: failure(r) ?? MESSAGES.badLogin }; // never says whether the id exists
      } catch (e) { if (e instanceof ApiNetworkError) return { ok: false, message: MESSAGES.offline }; throw e; }
    },
    async activate(code, loginId, password, profile = null) {
      try {
        const r = await api.post('/auth/activate', { code: String(code ?? '').trim(), loginId: String(loginId ?? '').trim(), password: String(password ?? ''), ...(profile ? { name: String(profile.name ?? '').trim(), birthDate: String(profile.birthDate ?? '').trim() } : {}) }, { anonymous: true });
        return r.ok ? { ok: true } : { ok: false, message: failure(r) ?? messageOf(r, '코드나 입력한 내용을 확인해 주세요.') };
      } catch (e) { if (e instanceof ApiNetworkError) return { ok: false, message: MESSAGES.offline }; throw e; }
    },
    /** The password reset code (made by the admin) + a new password. No login is created: the person logs in afterwards. */
    async reset(code, password) {
      try {
        const r = await api.post('/auth/reset', { code: String(code ?? '').trim(), password: String(password ?? '') }, { anonymous: true });
        return r.ok ? { ok: true } : { ok: false, message: failure(r) ?? messageOf(r, '코드나 입력한 내용을 확인해 주세요.') };
      } catch (e) { if (e instanceof ApiNetworkError) return { ok: false, message: MESSAGES.offline }; throw e; }
    },
    async logout() {
      synced?.queue.pause();
      try { await api.post('/auth/logout', {}, { anonymous: true }); } catch { /* the cookie is cleared by the server when it can be reached; here we just forget the user */ }
      user = null; synced = null; loader = null; serverDesigner = null; apply(null); setActivePlan(null); emit();
    },
    /** The participant's own records from the server (null when offline / not a subject): merged with the local ones by the results tab, server wins. */
    async myRecords() {
      if (!synced) return null;
      try { const r = await api.get('/my/records'); return r.ok ? (r.body?.records ?? []).map((x) => ({ ...x.record, id: x.clientRecordId })) : null; } catch { return null; }
    },
    syncStatus: () => (synced ? { ...synced.queue.status(), settings: loader?.current()?.source ?? null } : null),
    retrySync: () => synced?.queue.flush({ force: true }),
    onSyncChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
    /** Backup of every record on this device, no network, works before login. */
    async backupJson() { return exportToJson(await exportRecords(local)); },
  };
  function syncStatus() { return synced ? { ...synced.queue.status(), settings: loader?.current()?.source ?? null } : null; }
}
