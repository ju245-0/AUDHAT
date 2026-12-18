// DEV ONLY: fills an (empty) database with throwaway local accounts and clearly synthetic records, using the server's own service functions
// (hashing, validation, codes, linking). Never part of the production server build (see vite.seed.config.js and docs/run-locally.md).
// The passwords below are public on purpose: they only exist in a local, git-ignored dev database.
import { randomBytes } from 'node:crypto';
import { createServices } from '../../server/services.js';
import preset from '../../src/config/designerPreset.json';
import { syntheticRawDay } from './rawDay.js';
import { tagSentence } from '../../src/activities/dictation/tagging.js';

export const DEV_ACCOUNTS = Object.freeze({
  admin: { loginId: 'dev.admin', password: 'local-dev-pw-admin-2026' },
  expert1: { loginId: 'dev.expert1', password: 'local-dev-pw-expert1-2026' },
  expert2: { loginId: 'dev.expert2', password: 'local-dev-pw-expert2-2026' },
  kid1: { loginId: 'dev.kid1', password: 'local-dev-pw-kid1-2026' },
  kid2: { loginId: 'dev.kid2', password: 'local-dev-pw-kid2-2026' },
  kid4: { loginId: 'dev.kid4', password: 'local-dev-pw-kid4-2026' },
  cg1: { loginId: 'dev.cg1', password: 'local-dev-pw-cg1-2026' },
});
// The demo client (client role only, for visitors). Its password is NOT in this file: the commands read it from the git-ignored local file .env.local (DEMO_PASSWORD,
// made once and then kept; see demoPassword.js). Without a password argument (tests) a random one is made for that run only.
export const DEMO_LOGIN_ID = 'dev.demo';
// The demo client's own activity selection (개별 설계) = the same as C-0001's version 2: the three speech-recognition activities are left out.
// Extra visitor accounts added by server:add-demo (same password as dev.demo): one demo expert (all three expert modes) and three more demo clients that belong to that expert.
export const DEMO_EXPERT_LOGIN_ID = 'dev.demoexpert';
export const DEMO_EXTRA_CLIENT_LOGIN_IDS = Object.freeze(['dev.demo2', 'dev.demo3', 'dev.demo4']);
export const DEMO_PLAN_ACTIVITIES = Object.freeze(['instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction', 'song_word']);

/** Adds the demo client (+ its caregiver code) for one expert: issues the codes, signs the client up, saves + activates the individual design. No records. Not idempotent by itself: callers check the login id first. */
export function addDemoClient({ svc, as, expertCode, password, loginId = DEMO_LOGIN_ID }) {
  const demo = svc.issueClient(as(expertCode, 'issuer'));
  svc.activate({ code: demo.client.activationCode, loginId, password, name: '가상 데모 내담자', birthDate: '2016-01-01' });
  const designer = as(expertCode, 'designer');
  const v = svc.createPlanVersion(designer, demo.client.code, { document: { schemaVersion: 1, activities: [...DEMO_PLAN_ACTIVITIES], rule: 'none', note: '' }, note: '시연: 음성 인식 활동 3개 제외' });
  svc.activatePlanVersion(designer, demo.client.code, v.version);
  return demo;
}

/** Adds the demo expert: created by the admin, signed up with the given password. Returns the expert's code. */
export function addDemoExpert({ svc, as, adminCode, password }) {
  const made = svc.createExpert(as(adminCode, 'admin'));
  svc.activate({ code: made.activationCode, loginId: DEMO_EXPERT_LOGIN_ID, password });
  return made.code;
}

const ACTIVITIES = [['cheongbaek_flags', '청기백기'], ['voice_reaction', '목소리 반응하기'], ['dictation', '받아 말하기']];
const dayText = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** One SYNTHETIC session record (made-up numbers; the note inside says so). */
function session(id, at, activityId, tags, flow) {
  return {
    id, userId: 'x', activityId, sessionId: id, kind: 'session', recordedAt: at.toISOString(), mode: 'regular', completedTrials: tags.length,
    data: { status: 'completed', synthetic: 'made-up local test data, not a real participant', units: tags.map((t, i) => ({ id: `t${i}:1`, tags: [t], measures: t === 'HIT' || t === 'COR' ? { rt_ms: 420 + ((i * 37) % 260) } : {}, attrs: { trialId: `t${i}` } })), raw: [], presented: [], settings: {}, eventLog: 'v1', ...(flow ? { flow } : {}) },
  };
}

/** Puts three finished SYNTHETIC days (3, 2 and 1 days back; 3 activities each, all in the demo plan) into one client's history, so the client starts on day 4 with a short trend.
 *  Ids are fixed per client code, so running it twice cannot add them twice (the server answers 200 for a record it already has). Returns how many records were newly stored. */
export function addDemoDays({ svc, as, clientCode, now = () => new Date() }) {
  const base = now(); let stored = 0;
  for (let back = 3; back >= 1; back -= 1) {
    const d = new Date(base.getTime() - back * 86400000); d.setHours(16, 0, 0, 0);
    const key = `SYN-${clientCode}-D${back}`; const flowId = `${key}-F`;
    const acts = [['cheongbaek_flags', '청기백기'], ['voice_reaction', '목소리 반응하기'], ['song_word', '노래 속 단어 찾기']];
    const plan = acts.map(([activityId, name], i) => ({ order: i + 1, activityId, name, status: 'completed', sessionId: `${key}-${i + 1}` }));
    const good = 5 + (3 - back); // slowly "improving" made-up numbers
    const recs = [
      { id: flowId, userId: 'x', activityId: 'daily_flow', sessionId: flowId, kind: 'flow', mode: 'regular', recordedAt: new Date(d.getTime() + 30 * 60000).toISOString(), data: { status: 'completed', startedAt: d.toISOString(), endedAt: new Date(d.getTime() + 30 * 60000).toISOString(), mode: 'regular', day: dayText(d), plan, preference: null, dailyEvaluation: null, resultsViewedAt: null, synthetic: 'made-up local test data' } },
      session(`${key}-1`, new Date(d.getTime() + 5 * 60000), 'cheongbaek_flags', [...Array(good).fill('COR'), 'OMI', 'OMI', 'LAT'], { dailySessionId: flowId, order: 1 }),
      session(`${key}-2`, new Date(d.getTime() + 12 * 60000), 'voice_reaction', [...Array(good).fill('HIT'), 'OMI', 'LAT', 'OMI'], { dailySessionId: flowId, order: 2 }),
      session(`${key}-3`, new Date(d.getTime() + 20 * 60000), 'song_word', [...Array(good).fill('HIT'), 'OMI', 'OMI'], { dailySessionId: flowId, order: 3 }),
    ];
    for (const rec of recs) { const r = svc.uploadRecord(as(clientCode, 'client'), { record: rec }); if (r.status !== 201 && r.status !== 200) throw new Error(`기록 올리기 실패: ${rec.id}`); if (r.status === 201) stored += 1; }
  }
  return stored;
}

/** Creates all accounts and the synthetic records. Throws if the database already has users. Returns what to print. */
export function seedDev({ db, now = () => new Date(), demoPassword = randomBytes(12).toString('base64url') }) {
  const svc = createServices({ db, now });
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) throw new Error('이 데이터베이스에는 이미 계정이 있어요.');
  const out = [];
  const admin = svc.createAdmin(DEV_ACCOUNTS.admin);
  const as = (code, mode) => ({ ...svc.userByCode(code), mode }); // the account acting in one mode, like a real request
  const adminUser = as(admin.code, 'admin');
  out.push({ role: '관리자', code: admin.code, ...DEV_ACCOUNTS.admin });
  const FICTIONAL = { kid1: { name: '가상 내담자 하나', birthDate: '2015-03-05' }, kid2: { name: '가상 내담자 둘', birthDate: '2014-11-20' }, kid4: { name: '가상 내담자 넷', birthDate: '2013-06-14' } }; // obviously made-up names, local development only
  const signUp = (activationCode, key, extra = {}) => svc.activate({ code: activationCode, loginId: DEV_ACCOUNTS[key].loginId, password: DEV_ACCOUNTS[key].password, ...extra });
  const expert = (key, label) => {
    const made = svc.createExpert(adminUser);
    signUp(made.activationCode, key);
    out.push({ role: label, code: made.code, ...DEV_ACCOUNTS[key] });
    return svc.userByCode(made.code);
  };
  const expert1 = expert('expert1', '전문가 1');
  const expert2 = expert('expert2', '전문가 2');
  // An expert in issuer mode issues each client code (the caregiver code comes with it); the issuing expert is the designer-owner and counselor of the client.
  // Some clients have signed up (so they have a name), some have not (only their activation codes exist): both kinds are useful for trying the 계정 발급 screen.
  const issue = (issuer, key, label, { signedUp = true, caregiverKey = null } = {}) => {
    const r = svc.issueClient(as(issuer.code, 'issuer'));
    if (signedUp) signUp(r.client.activationCode, key, FICTIONAL[key]);
    out.push({ role: label, code: r.client.code, ...(signedUp ? DEV_ACCOUNTS[key] : { loginId: '(가입 전)', password: '-', activationCode: r.client.activationCode }) });
    if (caregiverKey) signUp(r.caregiver.activationCode, caregiverKey);
    out.push({ role: `  └ 보호자 (${label})`, code: r.caregiver.code, ...(caregiverKey ? DEV_ACCOUNTS[caregiverKey] : { loginId: '(가입 전)', password: '-', activationCode: r.caregiver.activationCode }) });
    return svc.userByCode(r.client.code);
  };
  const kid1 = issue(expert1, 'kid1', '내담자 1 (합성 기록 있음, 보호자 가입함)', { caregiverKey: 'cg1' });
  const kid2 = issue(expert1, 'kid2', '내담자 2 (기록 없음)');
  issue(expert1, 'kid3', '내담자 3 (가입 전, 이름 없음)', { signedUp: false });
  issue(expert2, 'kid4', '내담자 4 (전문가 2의 내담자)');
  issue(expert2, 'kid5', '내담자 5 (전문가 2, 가입 전)', { signedUp: false });
  // demo client: a client-role account (expert 1's client, no records, signed up). Its caregiver code comes with it by design and is left unactivated.
  const demo = addDemoClient({ svc, as, expertCode: expert1.code, password: demoPassword });
  out.push({ role: '내담자 6 (데모, 기록 없음)', code: demo.client.code, loginId: DEMO_LOGIN_ID, password: demoPassword, passwordHidden: true });
  out.push({ role: '  └ 보호자 (내담자 6)', code: demo.caregiver.code, loginId: '(가입 전)', password: '-', activationCode: demo.caregiver.activationCode });
  svc.link(adminUser, expert2.code, kid1.code); // an extra expert linked by the admin: expert 2 sees client 1 in counselor mode only

  // the existing example preset, exactly as it is, saved by the designer mode of expert 1 through the same service functions as the settings API, then made active
  const designer = as(expert1.code, 'designer');
  const saved = svc.createVersion(designer, 'DESIGNER', designer.id, { document: preset, note: '예시 프리셋 (개발용 시드)' });
  svc.activateVersion(designer, 'DESIGNER', designer.id, saved.version);
  void kid2;

  // four finished days (3 activities each) + two older single sessions, all SYNTHETIC
  const base = now();
  let n = 0;
  const put = (rec) => { const r = svc.uploadRecord(as(kid1.code, 'client'), { record: rec }); if (r.status !== 201) throw new Error(`기록 올리기 실패: ${rec.id}`); n += 1; };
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
