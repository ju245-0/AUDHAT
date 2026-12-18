// DEV ONLY: the demo client's password lives in the git-ignored local file .env.local (key DEMO_PASSWORD), never in a committed file and never printed.
// Read it when it is there; otherwise make one random value ONCE, append it to that file, and keep using the same value from then on (until the file's line is removed).
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

export const DEMO_PASSWORD_KEY = 'DEMO_PASSWORD';

/** @returns {{ password: string, created: boolean, file: string }} */
export function readOrCreateDemoPassword(file = resolve('.env.local')) {
  if (existsSync(file)) {
    const found = [...readFileSync(file, 'utf8').matchAll(new RegExp(`^${DEMO_PASSWORD_KEY}=(.+)$`, 'gm'))].map((m) => m[1].trim()).filter(Boolean);
    if (found.length) return { password: found[found.length - 1], created: false, file };
  }
  const password = randomBytes(12).toString('base64url'); // 16 characters
  const lead = existsSync(file) && !readFileSync(file, 'utf8').endsWith('\n') && readFileSync(file, 'utf8').length > 0 ? '\n' : '';
  appendFileSync(file, `${lead}${DEMO_PASSWORD_KEY}=${password}\n`, { encoding: 'utf8' });
  return { password, created: true, file };
}
