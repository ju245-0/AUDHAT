// @vitest-environment node
// The Workers crypto (WebCrypto / nodejs_compat scrypt) and the Node crypto must agree byte for byte, so one database works with either server.
import { describe, expect, it } from 'vitest';
import { createWebCrypto } from '../../worker/webCrypto.js';
import { nodeCrypto, canonicalJson } from '../../server/security.js';
import { buildValidatorsSource, VALIDATORS_FILE } from '../../tools/d1/buildValidators.js';
import { readFileSync } from 'node:fs';

const PEPPER = 'parity-pepper-parity-pepper-parity-0123456789';

describe('Workers crypto = Node crypto', () => {
  it('tokenHash gives the same hex for the same pepper and token (also for non-ASCII text)', async () => {
    const prev = process.env.AUDHAT_TOKEN_PEPPER; process.env.AUDHAT_TOKEN_PEPPER = PEPPER;
    try {
      const w = createWebCrypto(PEPPER);
      for (const t of ['abc', 'A'.repeat(100), '한글 토큰', canonicalJson({ b: 1, a: [1, 2, { z: null }] })]) expect(await w.tokenHash(t)).toBe(nodeCrypto.tokenHash(t));
    } finally { if (prev === undefined) delete process.env.AUDHAT_TOKEN_PEPPER; else process.env.AUDHAT_TOKEN_PEPPER = prev; }
  });
  it('a password hashed by one verifies on the other (both directions); wrong passwords and junk fail; the format is scrypt$N$r$p$salt$hash', async () => {
    const w = createWebCrypto(PEPPER);
    const fromWeb = await w.hashPassword('correct-horse-1');
    const fromNode = nodeCrypto.hashPassword('correct-horse-1');
    expect(fromWeb).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(fromNode.split('$').slice(0, 4)).toEqual(fromWeb.split('$').slice(0, 4));
    expect(nodeCrypto.verifyPassword('correct-horse-1', fromWeb)).toBe(true);
    expect(await w.verifyPassword('correct-horse-1', fromNode)).toBe(true);
    expect(await w.verifyPassword('wrong-horse-1', fromNode)).toBe(false);
    expect(await w.verifyPassword('x', 'not-a-hash')).toBe(false);
  });
  it('tokens are url-safe random text of the same shape; the dummy hash is made once, on first use', async () => {
    const w = createWebCrypto(PEPPER);
    const t = w.newToken(32);
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(w.newToken(32)).not.toBe(t);
    expect(await w.dummyHash()).toBe(await w.dummyHash());
    expect(() => createWebCrypto('')).toThrow();
  });
});

describe('generated request-shape validators', () => {
  it('worker/validators.generated.js is up to date with the schemas in server/routes.js (run `npm run d1:validators`)', () => {
    expect(readFileSync(VALIDATORS_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(buildValidatorsSource());
  });
});
