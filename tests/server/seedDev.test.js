// The dev seed (tools/seedDev): works on an empty database, refuses one that has users, and its fixed accounts can log in and read synthetic records.
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { createServices } from '../../server/services.js';
import { DEV_ACCOUNTS, seedDev } from '../../tools/seedDev/seedData.js';

describe('seedDev', () => {
  it('creates the five accounts, links the counselor, and uploads synthetic records for subject 1 only', () => {
    const db = openDb(':memory:');
    const r = seedDev({ db });
    expect(r.accounts.map((a) => a.code)).toEqual(['A-0001', 'D-0001', 'C-0001', 'S-0001', 'S-0002']);
    expect(r.recordCount).toBe(18);
    const svc = createServices({ db });
    const designer = svc.userByCode('D-0001');
    const versions = svc.listVersions('DESIGNER', designer.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, active: true, authorCode: 'D-0001' });
    const kid = svc.userByCode('S-0001');
    const used = svc.mySettings(kid);
    expect(used.settingsUsed).toMatchObject({ ownerType: 'DESIGNER', ownerId: 'D-0001', version: 1, isActive: true });
    expect(Object.keys(used.document.exampleCells ?? {}).length).toBeGreaterThan(0); // every preset number is marked as an example
    for (const a of Object.values(DEV_ACCOUNTS)) expect(svc.login({ loginId: a.loginId, password: a.password }).user.loginId).toBe(a.loginId);
    const counselor = svc.userByCode('C-0001');
    expect(svc.listSubjects(counselor).map((s) => s.code).sort()).toEqual(['S-0001', 'S-0002']);
    expect(svc.myRecords(svc.userByCode('S-0001')).records.length).toBe(18);
    expect(svc.myRecords(svc.userByCode('S-0002')).records.length).toBe(0);
  });
  it('refuses a database that already has users', () => {
    const db = openDb(':memory:');
    seedDev({ db });
    expect(() => seedDev({ db })).toThrow(/이미 계정/);
  });
});
