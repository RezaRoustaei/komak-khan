// Writes a local page showing a sample of a project's questions as people will see them: image, wording and
// buttons, with why each was asked. For reviewing box placement and wording before going live.
//
//   node import/preview.ts sur-esrafil [count]     → $KOMAK_DATA/build/<project>/preview.html (open it in a browser)
//
// The page stays on this machine: it holds scan images, which are never published as a whole.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../shared/env.ts';

const project = process.argv[2];
const count = Number(process.argv[3] ?? 60);
if (!project) { console.error('usage: node import/preview.ts <project> [count]'); process.exit(1); }
const dir = dataDir('build', project);
const sql = readFileSync(join(dir, 'import.sql'), 'utf8');

interface Q { ref: string; kind: string; doubt: string; from: string; to: string; choices: string[]; needed: number }
const qs: Q[] = [];
const re = /^INSERT OR IGNORE INTO tasks .*? VALUES \('([^']+)', '[^']+', '[^']*', \(.*?\), '(word|line)', '(\w+)', (NULL|\d+), (NULL|\d+), .*? '((?:[^']|'')*)', (\d+), \d+\);$/;
for (const line of sql.split('\n')) {
  const m = line.match(re);
  if (m) qs.push({ ref: m[1], kind: m[2], doubt: m[3], from: m[4], to: m[5], choices: JSON.parse(m[6].replace(/''/g, "'")), needed: +m[7] });
}
// An even spread over the project, so every kind of page shows up.
const step = Math.max(1, Math.floor(qs.length / count));
const sample = qs.filter((_, i) => i % step === 0).slice(0, count);

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const why: Record<string, string> = {
  marks: 'only marks or spacing differ · 1 person', majority: 'two machines against one · 1 person',
  letters: 'no majority · 2 people', single: 'one machine only · 2 people', none: 'unreadable · typed by 2 people',
};
const cards = sample.map(q => {
  const img = readFileSync(join(dir, 'images', q.ref.slice(project.length + 1) + '.jpg')).toString('base64');
  const caption = q.choices.length === 0 ? 'ماشین‌ها نتوانستند این را بخوانند. در کادر چه نوشته؟'
    : q.choices.length === 1 ? `در کادر نوشته «${esc(q.choices[0])}»؟`
    : q.kind === 'line' ? 'این سطر کدام است؟<ol>' + q.choices.map(c => `<li>${esc(c)}</li>`).join('') + '</ol>'
    : 'در کادر چه نوشته؟';
  const buttons = q.choices.length === 1 ? ['بله', 'نه، چیز دیگری است']
    : q.kind === 'line' ? q.choices.map((_, i) => String(i + 1)) : q.choices;
  return `<div class="q"><img src="data:image/jpeg;base64,${img}"><div class="cap">${caption}</div>
    <div class="btns">${buttons.map(b => `<span>${esc(b)}</span>`).join('')}${q.choices.length > 1 ? '<span class="m">هیچ‌کدام</span>' : ''}<span class="m">نمی‌دانم، بعدی</span></div>
    <div class="meta" dir="ltr">${esc(q.ref)} · ${why[q.doubt]}</div></div>`;
}).join('\n');

writeFileSync(join(dir, 'preview.html'), `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Preview: ${esc(project)}</title>
<style>body{margin:0;background:#e6ebee;font-family:Vazirmatn,Tahoma,sans-serif;color:#111}
main{max-width:460px;margin:0 auto;padding:16px}h1{font-size:18px}
.q{background:#fff;border-radius:12px;margin:0 0 18px;overflow:hidden;box-shadow:0 1px 2px #0002}
.q img{width:100%;display:block}.cap{padding:8px 12px;line-height:1.8}.cap ol{margin:4px 0;padding-inline-start:20px}
.btns{display:flex;flex-wrap:wrap;gap:4px;padding:0 8px 8px}.btns span{flex:1 1 40%;text-align:center;background:#f1f4f6;border-radius:8px;padding:8px 4px}
.btns .m{color:#557}.meta{font:12px ui-monospace,monospace;color:#789;padding:0 12px 10px}</style>
<main><h1>${sample.length} of ${qs.length} questions, spread over the project</h1>${cards}</main></html>`);
console.log(`${sample.length} of ${qs.length} questions → ${join(dir, 'preview.html')}`);
