// DEV ONLY: fills an (empty) database with throwaway local accounts and clearly synthetic records, using the server's own service functions
// (hashing, validation, codes, linking). Never part of the production server build (see vite.seed.config.js and docs/run-locally.md).
// The passwords below are public on purpose: they only exist in a local, git-ignored dev database.
import { createServices } from '../../server/services.js';
import preset from '../../src/config/designerPreset.json';
import { syntheticRawDay } from './rawDay.js';
import { tagSentence } from '../../src/activities/dictation/tagging.js';

export const DEV_ACCOUNTS = Object.freeze({
  admin: { loginId: 'dev.admin', password: 'local-dev-pw-admin-2026' },
  designer: { loginId: 'dev.designer', password: 'local-dev-pw-designer-2026' },
  counselor: { loginId: 'dev.counselor', password: 'local-dev-pw-counselor-2026' },
  kid1: { loginId: 'dev.kid1', password: 'local-dev-pw-kid1-2026' },
  kid2: { loginId: 'dev.kid2', password: 'local-dev-pw-kid2-2026' },
});

const ACTIVITIES = [['cheongbaek_flags', '청기백기'], ['voice_reaction', '목소리 반응하기'], ['dictation', '받아 말하기']];
const dayText = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** One SYNTHETIC session record (made-up numbers; the note inside says so). */
function session(id, at, activityId, tags, flow) {
  return {
    id, userId: 'x', activityId, sessionId: id, kind: 'session', recordedAt: at.toISOString(), mode: 'regular', completedTrials: tags.length,
    data: { status: 'completed', synthetic: 'made-up local test data, not a real participant', units: tags.map((t, i) => ({ id: `t${i}:1`, tags: [t], measures: t === 'HIT' || t === 'COR' ? { rt_ms: 420 + ((i * 37) % 260) } : {}, attrs: { trialId: `t${i}` } })), raw: [], presented: [], settings: {}, eventLog: 'v1', ...(flow ? { flow } : {}) },
  };
}

/** Creates all accounts and the synthetic records. Throws if the database already has users. Returns what to print. */
export function seedDev({ db, now = () => new Date() }) {
  const svc = createServices({ db, now });
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) throw new Error('이 데이터베이스에는 이미 계정이 있어요.');
  const out = [];
  const admin = svc.createAdmin(DEV_ACCOUNTS.admin);
  const adminUser = svc.userByCode(admin.code);
  out.push({ role: '관리자', code: admin.code, ...DEV_ACCOUNTS.admin });
  const FICTIONAL = { kid1: { name: '가상 참가자 하나', birthDate: '2015-03-05' }, kid2: { name: '가상 참가자 둘', birthDate: '2014-11-20' } }; // obviously made-up names, local development only
  const make = (actor, roles, key, label, ownerDesignerCode = undefined) => {
    const made = svc.createUser(actor, { roles, ownerDesignerCode });
    svc.activate({ code: made.activationCode, loginId: DEV_ACCOUNTS[key].loginId, password: DEV_ACCOUNTS[key].password, ...(FICTIONAL[key] ?? {}) });
    out.push({ role: label, code: made.code, ...DEV_ACCOUNTS[key] });
    return svc.userByCode(made.code);
  };
  const designer = make(adminUser, ['designer'], 'designer', '설계자');
  const counselor = make(adminUser, ['counselor'], 'counselor', '상담가');
  // participants and links are made by the admin (the only role that manages accounts); the designer only owns the settings that apply to them
  const kid1 = make(adminUser, ['subject'], 'kid1', '참가자 1 (합성 기록 있음)', designer.code);
  const kid2 = make(adminUser, ['subject'], 'kid2', '참가자 2 (기록 없음)', designer.code);
  svc.link(adminUser, counselor.code, kid1.code);
  svc.link(adminUser, counselor.code, kid2.code);

  // the existing example preset, exactly as it is, saved by the designer through the same service functions as the settings API, then made active
  const saved = svc.createVersion(designer, 'DESIGNER', designer.id, { document: preset, note: '예시 프리셋 (개발용 시드)' });
  svc.activateVersion(designer, 'DESIGNER', designer.id, saved.version);

  // four finished days (3 activities each) + two older single sessions, all SYNTHETIC
  const base = now();
  let n = 0;
  const put = (rec) => { const r = svc.uploadRecord(kid1, { record: rec }); if (r.status !== 201) throw new Error(`기록 올리기 실패: ${rec.id}`); n += 1; };
  for (let back = 4; back >= 1; back -= 1) {
    const d = new Date(base.getTime() - back * 86400000); d.setHours(16, 0, 0, 0);
    const flowId = `SYN-DAY${back}`;
    const plan = ACTIVITIES.map(([activityId, name], i) => ({ order: i + 1, activityId, name, status: 'completed', sessionId: `SYN-${back}-${i + 1}` }));
    put({ id: flowId, userId: 'x', activityId: 'daily_flow', sessionId: flowId, kind: 'flow', mode: 'regular', recordedAt: new Date(d.getTime() + 30 * 60000).toISOString(), data: { status: 'completed', startedAt: d.toISOString(), endedAt: new Date(d.getTime() + 30 * 60000).toISOString(), mode: 'regular', day: dayText(d), plan, preference: null, dailyEvaluation: null, resultsViewedAt: null, synthetic: 'made-up local test data' } });
    const good = 6 + (4 - back); // slowly "improving" made-up numbers
    const tags = (hit, bad) => [...Array(hit).fill('COR'), ...Array(bad).fill('OMI'), 'LAT'];
    put(session(`SYN-${back}-1`, new Date(d.getTime() + 5 * 60000), 'cheongbaek_flags', tags(good, 3), { dailySessionId: flowId, order: 1 }));
    put(session(`SYN-${back}-2`, new Date(d.getTime() + 12 * 60000), 'voice_reaction', [...Array(good).fill('HIT'), 'OMI', 'LAT', 'OMI'], { dailySessionId: flowId, order: 2 }));
    put(session(`SYN-${back}-3`, new Date(d.getTime() + 20 * 60000), 'dictation', [...Array(good - 1).fill('COR'), 'OMI', 'WRG', 'ORD'], { dailySessionId: flowId, order: 3 }));
  }
  // one extra finished day with SYNTHETIC raw / presented events for the four activities that have special counselor views (see rawDay.js)
  // dated a fixed 5 days back (never today), so a participant with history still starts today clean
  const rawDayAt = new Date(base.getTime() - 5 * 86400000); rawDayAt.setHours(14, 0, 0, 0);
  for (const rec of syntheticRawDay(rawDayAt, dayText)) put(rec);
  put(session('SYN-OLD-1', new Date(base.getTime() - 7 * 86400000), 'song_word', ['HIT', 'HIT', 'OMI', 'HIT', 'OMI', 'HIT'], null));
  put(session('SYN-OLD-2', new Date(base.getTime() - 6 * 86400000), 'song_word', ['HIT', 'OMI', 'OMI', 'HIT', 'HIT', 'HIT'], null));
  return { accounts: out, recordCount: n, settingsVersion: saved.version };
}
