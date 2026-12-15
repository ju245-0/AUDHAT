// Test helper: a local Cloudflare D1 (Miniflare, i.e. the same SQLite engine D1 runs on) with the real migration files applied.
import { readdirSync, readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { splitStatements } from '../../tools/d1/buildMigrations.js';
import { createD1Adapter } from '../../worker/d1Adapter.js';

const SCRIPT = 'export default { fetch() { return new Response("ok"); } }';
export async function makeD1() {
  const mf = new Miniflare({ modules: true, script: SCRIPT, d1Databases: { DB: `test-${Math.random().toString(36).slice(2)}` } });
  const d1 = await mf.getD1Database('DB');
  for (const file of readdirSync('worker/migrations').filter((f) => f.endsWith('.sql')).sort()) {
    for (const statement of splitStatements(readFileSync(`worker/migrations/${file}`, 'utf8'))) await d1.prepare(statement).run();
  }
  return { mf, d1, adapter: createD1Adapter(d1), close: () => mf.dispose() };
}
