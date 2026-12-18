// DEV ONLY command: npm run server:add-demo
// Adds the visitor demo accounts to the EXISTING dev database server/data/dev.sqlite WITHOUT deleting anything, all with the same password (.env.local, DEMO_PASSWORD; never printed):
//   dev.demo (client, expert E-0001's) + dev.demoexpert (a demo expert) + dev.demo2 / dev.demo3 / dev.demo4 (clients of the demo expert).
// dev.demo2 also gets three finished SYNTHETIC days of records. Each client gets the individual design without the three speech activities and no records. Safe to run again: an account whose login id exists is skipped, nothing else is changed.
// Stop nothing, restart nothing: the running dev server reads the database on every request. Refuses NODE_ENV=production and a database without the dev admin/expert.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDb } from '../../server/db.js';
import { createServices } from '../../server/services.js';
import { addDemoClient, addDemoDays, addDemoExpert, DEMO_EXPERT_LOGIN_ID, DEMO_EXTRA_CLIENT_LOGIN_IDS, DEMO_LOGIN_ID } from './seedData.js';
import { readOrCreateDemoPassword } from './demoPassword.js';

if (process.env.NODE_ENV === 'production') { console.error('NODE_ENV=production 에서는 실행하지 않아요.'); process.exit(1); }
const DEV_DB = process.argv.find((a) => a.startsWith('--db='))?.slice(5) ?? resolve('server/data/dev.sqlite'); // --db= is for a COPY used in checks
if (!existsSync(DEV_DB)) { console.error('개발용 데이터베이스가 없어요. 먼저: npm.cmd run server:seed-dev'); process.exit(1); }
const db = openDb(DEV_DB);
try {
  const exists = (loginId) => db.prepare('SELECT code FROM users WHERE loginId = ?').get(loginId);
  const admin = db.prepare("SELECT code FROM users WHERE code = 'A-0001' AND status = 'active'").get();
  const expert1 = db.prepare("SELECT code FROM users WHERE code = 'E-0001' AND status = 'active'").get();
  if (!admin || !expert1) { console.error('관리자 A-0001 또는 전문가 E-0001 이 없어요(개발용 시드가 아닌 데이터베이스인 것 같아요). 아무것도 바꾸지 않았어요.'); process.exit(1); }
  const svc = createServices({ db });
  const as = (code, mode) => ({ ...svc.userByCode(code), mode });
  const { password, created } = readOrCreateDemoPassword();
  const added = [];
  if (!exists(DEMO_LOGIN_ID)) { const d = addDemoClient({ svc, as, expertCode: expert1.code, password }); added.push(`${DEMO_LOGIN_ID} (${d.client.code}, 담당 ${expert1.code})`); }
  let demoExpertCode = exists(DEMO_EXPERT_LOGIN_ID)?.code;
  if (!demoExpertCode) { demoExpertCode = addDemoExpert({ svc, as, adminCode: admin.code, password }); added.push(`${DEMO_EXPERT_LOGIN_ID} (${demoExpertCode}, 전문가)`); }
  for (const loginId of DEMO_EXTRA_CLIENT_LOGIN_IDS) {
    if (exists(loginId)) continue;
    const d = addDemoClient({ svc, as, expertCode: demoExpertCode, password, loginId });
    added.push(`${loginId} (${d.client.code}, 담당 ${demoExpertCode})`);
  }
  // dev.demo2 starts with three finished synthetic days (day 4 is today). Safe to repeat: the record ids are fixed.
  const demo2 = exists('dev.demo2');
  if (demo2) { const n = addDemoDays({ svc, as, clientCode: demo2.code }); if (n) added.push(`dev.demo2 에 3일치 합성 기록 ${n}개`); }
  console.log(added.length ? `추가했어요: ${added.join(', ')}` : '데모 계정이 모두 이미 있어요. 아무것도 바꾸지 않았어요.');
  console.log(`비밀번호: .env.local 의 DEMO_PASSWORD (${created ? '이번에 새로 만들어 저장했어요' : '이미 있던 값을 썼어요'}). 화면에는 표시하지 않아요.`);
} finally { db.close(); }
