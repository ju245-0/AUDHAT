import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createMemoryStorage } from '../../src/storage/index.js';
import { runStorageContract } from './contract.js';

runStorageContract('in-memory', createMemoryStorage);

describe('storage boundary (no storage or network API anywhere in src/ yet)', () => {
  const walk = (dir) => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

  it('src/ never uses IndexedDB, localStorage, sessionStorage, fetch, XMLHttpRequest, WebSocket or sendBeacon', () => {
    // When the IndexedDB step is built, allow these names ONLY inside src/storage/ and keep this test for everything else.
    const forbidden = /\b(indexedDB|localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon)\b|\bfetch\s*\(/;
    for (const file of walk('src').filter((f) => /\.(js|html)$/.test(f))) {
      const code = readFileSync(file, 'utf-8').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
      expect(code, file).not.toMatch(forbidden);
    }
  });

  it('only src/storage/ imports from src/storage/ files directly (others use the index)', () => {
    for (const file of walk('src').filter((f) => f.endsWith('.js') && !f.replace(/\\/g, '/').startsWith('src/storage/'))) {
      const code = readFileSync(file, 'utf-8');
      expect(code, file).not.toMatch(/storage\/(interface|memoryStorage)\.js/);
    }
  });
});
