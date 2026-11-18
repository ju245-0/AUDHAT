// Reusable contract tests for any storage implementation (in-memory now, IndexedDB or server storage later).
// A future implementation passes `createStorage` (a function returning a FRESH, empty storage) to runStorageContract.
import { describe, it, expect } from 'vitest';
import { assertStorage } from '../../src/storage/index.js';

const rec = (over = {}) => ({
  userId: 'test-user-1',
  activityId: 'song_word',
  sessionId: 'S1',
  kind: 'trial',
  recordedAt: '2026-11-18T09:00:00.000Z',
  data: { tag: 'HIT', rt_ms: 640 },
  ...over,
});

export function runStorageContract(label, createStorage) {
  describe(`storage contract: ${label}`, () => {
    it('has exactly the three interface methods', () => {
      assertStorage(createStorage());
      expect(() => assertStorage({ saveRecord() {} })).toThrow(TypeError);
    });

    it('saves a record and returns an id; getRecords returns it unchanged plus the id', async () => {
      const s = createStorage();
      const id = await s.saveRecord(rec());
      expect(typeof id).toBe('string');
      expect(await s.getRecords({})).toEqual([{ ...rec(), id }]);
    });

    it('keeps a caller-supplied id, and saving the same id again replaces the record (upsert)', async () => {
      const s = createStorage();
      expect(await s.saveRecord(rec({ id: 'r1' }))).toBe('r1');
      await s.saveRecord(rec({ id: 'r1', data: { tag: 'OMI' } }));
      const all = await s.getRecords({});
      expect(all).toHaveLength(1);
      expect(all[0].data).toEqual({ tag: 'OMI' });
    });

    it('returns copies: changing a returned record, or the object that was saved, does not change what is stored', async () => {
      const s = createStorage();
      const input = rec({ id: 'r1' });
      await s.saveRecord(input);
      input.data.tag = 'CHANGED';
      const first = await s.getRecords({});
      first[0].data.tag = 'CHANGED_TOO';
      expect((await s.getRecords({}))[0].data.tag).toBe('HIT');
    });

    it('listRecords returns the same matches without the data payload', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'r1' }));
      const list = await s.listRecords({});
      expect(list).toEqual([{ id: 'r1', userId: 'test-user-1', activityId: 'song_word', sessionId: 'S1', kind: 'trial', recordedAt: '2026-11-18T09:00:00.000Z' }]);
      expect('data' in list[0]).toBe(false);
    });

    it('filters by userId, activityId, sessionId, kind, ids, and the inclusive from/to range', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a', recordedAt: '2026-11-16T10:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'b', recordedAt: '2026-11-17T10:00:00.000Z', userId: 'test-user-2' }));
      await s.saveRecord(rec({ id: 'c', recordedAt: '2026-11-18T10:00:00.000Z', activityId: 'cheongbaek_flags', sessionId: 'S2', kind: 'session' }));
      const ids = async (q) => (await s.getRecords(q)).map((r) => r.id);
      expect(await ids({ userId: 'test-user-2' })).toEqual(['b']);
      expect(await ids({ activityId: 'cheongbaek_flags' })).toEqual(['c']);
      expect(await ids({ sessionId: 'S2' })).toEqual(['c']);
      expect(await ids({ kind: 'trial' })).toEqual(['a', 'b']);
      expect(await ids({ ids: ['b', 'zzz'] })).toEqual(['b']);
      expect(await ids({ from: '2026-11-17T10:00:00.000Z' })).toEqual(['b', 'c']); // from is inclusive
      expect(await ids({ to: '2026-11-17T10:00:00.000Z' })).toEqual(['a', 'b']); // to is inclusive
      expect(await ids({ from: '2026-11-17T00:00:00.000Z', to: '2026-11-17T23:59:59.999Z', userId: 'test-user-2' })).toEqual(['b']);
      expect(await ids({ userId: 'nobody' })).toEqual([]);
      expect(await ids({})).toEqual(['a', 'b', 'c']);
    });

    it('returns records oldest recordedAt first, and in save order when the time is equal', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'late', recordedAt: '2026-11-18T12:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'early', recordedAt: '2026-11-18T08:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'tie1', recordedAt: '2026-11-18T10:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'tie2', recordedAt: '2026-11-18T10:00:00.000Z' }));
      expect((await s.getRecords({})).map((r) => r.id)).toEqual(['early', 'tie1', 'tie2', 'late']);
    });

    it('compares and orders recordedAt as instants even when the text precision differs', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'x', recordedAt: '2026-11-18T09:00:00Z' }));
      await s.saveRecord(rec({ id: 'y', recordedAt: '2026-11-18T08:59:59.999Z' }));
      expect((await s.getRecords({})).map((r) => r.id)).toEqual(['y', 'x']);
      expect((await s.getRecords({ from: '2026-11-18T09:00:00.000Z', to: '2026-11-18T09:00:00.000Z' })).map((r) => r.id)).toEqual(['x']);
    });

    it('rejects a malformed query with TypeError (unknown field, wrong type, bad date)', async () => {
      const s = createStorage();
      await s.saveRecord(rec());
      for (const bad of [{ nope: 1 }, { userId: 5 }, { userId: '' }, { ids: 'a' }, { ids: [1] }, { from: 'yesterday' }, { to: 5 }, null, []]) {
        await expect(s.getRecords(bad), JSON.stringify(bad)).rejects.toThrow(TypeError);
        await expect(s.listRecords(bad), JSON.stringify(bad)).rejects.toThrow(TypeError);
      }
    });

    it('an empty ids list matches nothing; from later than to matches nothing', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a' }));
      expect(await s.getRecords({ ids: [] })).toEqual([]);
      expect(await s.getRecords({ from: '2026-11-19T00:00:00.000Z', to: '2026-11-18T00:00:00.000Z' })).toEqual([]);
    });

    it('keeps many records and many saves at once consistent', async () => {
      const s = createStorage();
      const ids = await Promise.all(Array.from({ length: 40 }, (_, i) => s.saveRecord(rec({ recordedAt: `2026-11-18T09:00:${String(i % 60).padStart(2, '0')}.000Z`, data: { i } }))));
      expect(new Set(ids).size).toBe(40);
      const all = await s.getRecords({});
      expect(all).toHaveLength(40);
      expect(all.map((r) => r.data.i)).toEqual(Array.from({ length: 40 }, (_, i) => i)); // time order, which here equals save order
    });

    it('works with no query argument', async () => {
      const s = createStorage();
      await s.saveRecord(rec());
      expect(await s.getRecords()).toHaveLength(1);
      expect(await s.listRecords()).toHaveLength(1);
    });

    it('rejects records that do not follow the envelope or cannot be stored as JSON', async () => {
      const s = createStorage();
      const bad = [
        null, 'text', [],
        rec({ userId: '' }), rec({ userId: undefined }), { ...rec(), activityId: 5 },
        rec({ recordedAt: '2026-11-18' }), rec({ recordedAt: 'yesterday' }),
        rec({ data: undefined }), rec({ data: [] }), rec({ data: 'x' }),
        rec({ id: 5 }), rec({ sessionId: '' }),
        rec({ data: { x: undefined } }), rec({ data: { x: NaN } }), rec({ data: { x: Infinity } }),
        rec({ data: { x: () => 1 } }), rec({ data: { x: new Date() } }), rec({ data: { x: new Map() } }),
        rec({ data: { nested: [1, { y: undefined }] } }),
      ];
      for (const record of bad) await expect(s.saveRecord(record), JSON.stringify(record)).rejects.toThrow(TypeError);
      expect(await s.getRecords({})).toEqual([]); // nothing was stored
    });

    it('accepts nested JSON data (arrays, objects, null, booleans, numbers, strings)', async () => {
      const s = createStorage();
      const data = { trials: [{ tag: 'COR', rt_ms: 512.5, flags: [true, false, null] }], note: '한글 메모' };
      const id = await s.saveRecord(rec({ data }));
      expect((await s.getRecords({ ids: [id] }))[0].data).toEqual(data);
    });

    it('storages created separately do not share records', async () => {
      const a = createStorage();
      const b = createStorage();
      await a.saveRecord(rec());
      expect(await b.getRecords({})).toEqual([]);
    });
  });
}
