// The dev seed (tools/seedDev): works on an empty database, refuses one that has users, and its fixed accounts can log in and read synthetic records.
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { createServices } from '../../server/services.js';
import { DEV_ACCOUNTS, seedDev } from '../../tools/seedDev/seedData.js';
import { dictationChips, instructionTimeline, songTimeline, voiceMap } from '../../src/counselor/frame/visuals.js';

describe('seedDev', () => {
  it('creates the five accounts, links the counselor, and uploads synthetic records for subject 1 only', () => {
    const db = openDb(':memory:');
    const r = seedDev({ db });
    expect(r.accounts.map((a) => a.code)).toEqual(['A-0001', 'D-0001', 'C-0001', 'S-0001', 'S-0002']);
    expect(r.recordCount).toBe(23);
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
    expect(svc.myRecords(svc.userByCode('S-0001')).records.length).toBe(23);
    expect(svc.myRecords(svc.userByCode('S-0002')).records.length).toBe(0);
  });
  it('the synthetic raw day gives the four counselor activity views real data (and is marked synthetic)', () => {
    const db = openDb(':memory:'); seedDev({ db });
    const recs = createServices({ db }).myRecords(createServices({ db }).userByCode('S-0001')).records.map((x) => x.record ?? x);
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
