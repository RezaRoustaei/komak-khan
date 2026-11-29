// Uploads a project's question images to the bot's R2 bucket through the admin route.
//
//   node import/upload.ts sur-esrafil [--check]
//
// Each finished upload is appended to $KOMAK_DATA/build/<project>/uploaded-<host>.txt, so a stopped upload resumes where
// it was. --check asks the bucket instead of trusting that list (slower; use after deleting a bucket).

import { readdirSync, readFileSync, existsSync, appendFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { dataDir, env } from '../shared/env.ts';

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else if (e.name.endsWith('.jpg')) yield p;
  }
}

const project = process.argv[2];
if (!project) { console.error('usage: node import/upload.ts <project> [--check]'); process.exit(1); }
const check = process.argv.includes('--check');
const base = env('KOMAK_BOT_URL').replace(/\/$/, '');
const secret = env('ADMIN_SECRET');
const imgDir = dataDir('build', project, 'images');
// One list per bot address: the local test bucket and the real one are different buckets.
const doneFile = dataDir('build', project, `uploaded-${new URL(base).host.replace(/[^a-z0-9.-]/gi, '_')}.txt`);
// Each entry is "key<TAB>drawing": an image redrawn since (a changed box) is uploaded again.
const manifestFile = dataDir('build', project, 'images.json');
const manifest: Record<string, string> = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
const drawingOf = (key: string) => manifest[key.slice(project.length + 1).replace(/\.jpg$/, '')] ?? '';
const done = new Set(existsSync(doneFile) ? readFileSync(doneFile, 'utf8').split('\n').filter(Boolean) : []);
const entry = (key: string) => `${key}\t${drawingOf(key)}`;

const files = [...walk(imgDir)];
let uploaded = 0, skipped = 0;
const CONCURRENCY = 6;
async function one(file: string) {
  const key = `${project}/${relative(imgDir, file).split('\\').join('/')}`;
  const url = `${base}/admin/images/${encodeURIComponent(key)}`;
  if (!check && done.has(entry(key))) { skipped++; return; }
  if (check) {
    const head = await fetch(url, { method: 'HEAD', headers: { 'x-admin-secret': secret } });
    if (head.status === 200 && done.has(entry(key))) { skipped++; return; }
  }
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { method: 'PUT', headers: { 'x-admin-secret': secret }, body: readFileSync(file) });
    if (res.ok) break;
    if (attempt >= 4) throw new Error(`${key}: ${res.status} ${await res.text()}`);
    await new Promise(r => setTimeout(r, 1000 * attempt));
  }
  appendFileSync(doneFile, entry(key) + '\n');
  if (++uploaded % 200 === 0) console.log(`  ${uploaded} uploaded`);
}
const queue = [...files];
await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (queue.length) await one(queue.shift()!); }));
console.log(`${uploaded} uploaded, ${skipped} already there, ${files.length} in all`);
