// The dev seed (tools/seedDev): works on an empty database, refuses one that has users, and its fixed accounts can log in and read synthetic records.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { createServices } from '../../server/services.js';
import { DEV_ACCOUNTS, seedDev } from '../../tools/seedDev/seedData.js';
import { readOrCreateDemoPassword } from '../../tools/seedDev/demoPassword.js';
import { dictationChips, instructionTimeline, songTimeline, voiceMap } from '../../src/counselor/frame/visuals.js';

describe('seedDev', () => {
  it('builds the dev accounts in the new scheme: an admin, two experts, clients with caregivers (some signed up with names, some not), synthetic records for client 1 only', () => {
    const db = openDb(':memory:');
    const r = seedDev({ db });
    expect(r.accounts.map((a) => a.code)).toEqual(['A-0001', 'E-0001', 'E-0002', 'C-0001', 'CG-0001', 'C-0002', 'CG-0002', 'C-0003', 'CG-0003', 'C-0004', 'CG-0004', 'C-0005', 'CG-0005', 'C-0006', 'CG-0006']);
    expect(r.recordCount).toBe(23);
    const svc = createServices({ db });
    const as = (code, mode) => ({ ...svc.userByCode(code), mode });
    const expert1 = svc.userByCode('E-0001');
    const versions = svc.listVersions('DESIGNER', expert1.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, active: true, authorCode: 'E-0001' });
    const kid = as('C-0001', 'client');
    const used = svc.mySettings(kid);
    expect(used.settingsUsed).toMatchObject({ ownerType: 'DESIGNER', ownerId: 'E-0001', version: 1, isActive: true });
    expect(Object.keys(used.document.exampleCells ?? {}).length).toBeGreaterThan(0); // every preset number is marked as an example
    for (const a of Object.values(DEV_ACCOUNTS)) expect(svc.login({ loginId: a.loginId, password: a.password }).user.loginId).toBe(a.loginId);
    // expert 1 issued clients 1-3; expert 2 issued 4-5 and is linked to client 1 by the admin (counselor mode only)
    expect(svc.listSubjects(as('E-0001', 'counselor')).map((x) => x.code).sort()).toEqual(['C-0001', 'C-0002', 'C-0003', 'C-0006']);
    expect(svc.listSubjects(as('E-0002', 'designer')).map((x) => x.code).sort()).toEqual(['C-0004', 'C-0005']);
    expect(svc.listSubjects(as('E-0002', 'counselor')).map((x) => x.code).sort()).toEqual(['C-0001', 'C-0004', 'C-0005']);
    const own = svc.listOwnClients(as('E-0001', 'issuer')).clients;
    expect(own.map((c) => [c.code, c.status, c.caregiver.code, c.caregiver.status, c.profile?.name ?? null])).toEqual([
      ['C-0001', 'active', 'CG-0001', 'active', '가상 내담자 하나'], ['C-0002', 'active', 'CG-0002', 'invited', '가상 내담자 둘'], ['C-0003', 'invited', 'CG-0003', 'invited', null], ['C-0006', 'active', 'CG-0006', 'invited', '가상 데모 내담자']]);
    expect(svc.myRecords(kid).records.length).toBe(23);
    expect(svc.myRecords(as('C-0002', 'client')).records.length).toBe(0);
  });
  it('the demo client has the client role only, no records, the password it was given (a random one only when none is given), and the individual design without the three speech activities', () => {
    const run = (extra = {}) => { const db = openDb(':memory:'); const r = seedDev({ db, ...extra }); return { db, demo: r.accounts.find((a) => a.code === 'C-0006') }; };
    const given = run({ demoPassword: 'fixed-demo-password-for-test' });
    expect(given.demo.password).toBe('fixed-demo-password-for-test');
    const a = run(); const b = run();
    expect(a.demo.password).not.toBe(b.demo.password);
    expect(a.demo.password.length).toBeGreaterThanOrEqual(16);
    const svc = createServices({ db: given.db });
    expect(svc.login({ loginId: given.demo.loginId, password: 'fixed-demo-password-for-test' }).user.code).toBe('C-0006');
    expect(svc.myRecords({ ...svc.userByCode('C-0006'), mode: 'client' }).records.length).toBe(0);
    const plan = svc.readActivePlan({ ...svc.userByCode('E-0001'), mode: 'designer' }, 'C-0006');
    expect(plan.version).toBe(1);
    expect(plan.document.activities).toEqual(['instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction', 'song_word']);
  });
  it('the demo password file: made once and then kept; an existing value is used as it is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'audhat-demopw-')); const file = join(dir, '.env.local');
    try {
      writeFileSync(file, 'OTHER=1'); // a file without the key and without a final newline
      const first = readOrCreateDemoPassword(file);
      expect(first.created).toBe(true); expect(first.password.length).toBeGreaterThanOrEqual(16);
      const second = readOrCreateDemoPassword(file);
      expect(second.created).toBe(false); expect(second.password).toBe(first.password);
      expect(readFileSync(file, 'utf8')).toBe(`OTHER=1\nDEMO_PASSWORD=${first.password}\n`);
      writeFileSync(file, 'DEMO_PASSWORD=chosen-by-a-person\n');
      expect(readOrCreateDemoPassword(file)).toMatchObject({ password: 'chosen-by-a-person', created: false });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('the synthetic raw day gives the four counselor activity views real data (and is marked synthetic)', () => {
    const db = openDb(':memory:'); seedDev({ db });
    const recs = createServices({ db }).myRecords({ ...createServices({ db }).userByCode('C-0001'), mode: 'client' }).records.map((x) => x.record ?? x);
    const day = recs.filter((r) => String(r.id).startsWith('SYN-RAW'));
    expect(day).toHaveLength(5); expect(day.every((r) => /not a real participant/.test(r.data.synthetic))).toBe(true);
    const by = (a) => day.find((r) => r.activityId === a);
    const song = songTimeline(by('song_word')); expect(song.available).toBe(true); expect(song.trials).toHaveLength(2); expect(new Set(song.trials.flatMap((t) => t.presses.map((p) => p.kind)))).toEqual(new Set(['hit', 'late', 'repeat', 'stray', 'other']));
    expect(voiceMap(by('voice_reaction')).trials).toHaveLength(3);
    expect(instructionTimeline(by('instruction_key')).trials).toHaveLength(4);
    const d = dictationChips(by('dictation')); expect(d.trials).toHaveLength(3); expect(d.errorCount).toBeGreaterThan(0);
  });
  it('refuses a database that already has users', () => {
    const db = openDb(':memory:');
    seedDev({ db });
    expect(() => seedDev({ db })).toThrow(/이미 계정/);
  });
});
