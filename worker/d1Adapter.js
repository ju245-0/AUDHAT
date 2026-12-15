// The database adapter (contract: server/dbAdapter.js) over a Cloudflare D1 binding (env.DB). Pure JS, no Node APIs: it also runs in Workers.
// D1 has NO interactive transactions: `tx` is not available. Every change is one batch(), which D1 runs as one transaction (all statements or none), statements in order on one connection
// (so `changes()` and `last_insert_rowid()` refer to the statement before, which the batches in server/services.js rely on).
const norm = (params) => params.map((p) => (p === undefined ? null : p));

export function createD1Adapter(d1) {
  if (!d1 || typeof d1.prepare !== 'function') throw new TypeError('createD1Adapter needs a D1 database binding');
  const bound = (sql, params = []) => d1.prepare(sql).bind(...norm(params));
  const info = (r) => ({ changes: Number(r.meta?.changes ?? 0), lastInsertRowid: r.meta?.last_row_id ?? null });
  return {
    kind: 'd1',
    async one(sql, ...p) { return (await bound(sql, p).first()) ?? null; },
    async all(sql, ...p) { return (await bound(sql, p).all()).results ?? []; },
    async run(sql, ...p) { return info(await bound(sql, p).run()); },
    async batch(statements) {
      if (statements.length === 0) return [];
      const results = await d1.batch(statements.map(({ sql, params = [] }) => bound(sql, params)));
      return results.map((r) => ({ ...info(r), rows: r.results ?? [] }));
    },
    async tx() { throw new Error('D1 has no interactive transactions: use batch()'); },
  };
}
