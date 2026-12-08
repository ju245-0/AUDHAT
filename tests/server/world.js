// A small world used by the permission / records tests: admin; designers D1, D2; counselors C1 (linked to S1), C2 (unlinked);
// M = designer + counselor (owns S3, linked as counselor to S2); subjects S1 (owner D1), S2 (owner D2), S3 (owner M). Accounts and links are made by the admin (the only role that manages accounts).
import { makeServer, rec } from './helpers.js';

export async function buildWorld(opts) {
  const s = makeServer(opts);
  const A = { c: await s.admin(), name: 'admin', code: 'A-0001' }; // the first account of a fresh database
  const mk = async (name, roles, loginId) => ({ name, ...(await s.account(A.c, roles, loginId)) });
  const D1 = await mk('D1', ['designer'], 'designer.one'); const D2 = await mk('D2', ['designer'], 'designer.two');
  const C1 = await mk('C1', ['counselor'], 'counselor.one'); const C2 = await mk('C2', ['counselor'], 'counselor.two');
  const M = await mk('M', ['designer', 'counselor'], 'multi.role');
  const sub = async (name, owner, loginId) => ({ name, ...(await s.account(A.c, null, loginId, { subject: true, ownerDesignerCode: owner.code })) });
  const S1 = await sub('S1', D1, 'subject.one'); const S2 = await sub('S2', D2, 'subject.two'); const S3 = await sub('S3', M, 'subject.three');
  await A.c.post(`/subjects/${S1.code}/counselors`, { counselorCode: C1.code });
  await A.c.post(`/subjects/${S2.code}/counselors`, { counselorCode: M.code });
  for (const [x, id] of [[S1, 'u1'], [S2, 'u2'], [S3, 'u3']]) await x.c.post('/records', { record: rec(id) });
  const anon = { name: 'anon', c: s.client('9.9.9.9') };
  return { s, A, D1, D2, C1, C2, M, S1, S2, S3, anon };
}
