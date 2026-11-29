// Reads the repository's .env (git-ignored) for the import and export scripts. The environment wins over the file.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function env(name: string, required = true): string {
  if (process.env[name]) return process.env[name]!;
  const file = join(ROOT, '.env');
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && m[1] === name) return m[2].replace(/^["']|["']$/g, '');
    }
  }
  if (required) throw new Error(`${name} is not set: add it to .env (see .env.example)`);
  return '';
}

/** Where all data lives, outside the repository. */
export function dataDir(...parts: string[]): string {
  return join(env('KOMAK_DATA'), ...parts);
}
