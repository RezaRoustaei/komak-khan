// Prepares Sur-e Esrafil as a book folder (see README.md, "Book folders") from the raw readings:
//
//   node import/prepare/sur-esrafil.ts
//
// Reads $KOMAK_DATA/import/sur-esrafil/readings/ (Khana k5's line boxes and images; Claude, Gemini Pro and Gemini
// Flash page texts) and writes $KOMAK_DATA/books/sur-esrafil/lines.jsonl and images/. book.json is written only if
// it does not exist yet, since the owner edits it. Images already written are skipped.

import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../../shared/env.ts';
import { lettersKey } from '../../shared/persian.ts';
import { matchLines, type Box } from './match.ts';

const RAW = dataDir('import', 'sur-esrafil', 'readings');
const OUT = dataDir('books', 'sur-esrafil');

// Scan pages 1-10 are the 1980s reprint's front matter (publisher's pages and a modern preface) and 293-298 its
// back matter (a photo plate, blank sheets, a modern note on Dehkhoda): not the 1907-09 paper, and not covered by
// its rights note. Issue 1 begins on page 11 ("شماره ۱ ... صفحه ۱").
const FIRST_PAGE = 11, LAST_PAGE = 292;

// The held-out issues must come out on exactly these scan pages, or the script stops: they are Khana's test set.
const HELD_OUT: Record<string, number[]> = {
  '6': [53, 54, 55, 56, 57, 58, 59, 60],
  '17': [141, 142, 143, 144, 145, 146, 147, 148],
  '31': [253, 254, 255, 256, 257, 258, 259, 260],
};

// Readers, best first: the suggested text comes from the first reader in the largest group that agrees.
const READERS = ['claude', 'gemini', 'gemini-flash', 'khana-k5'] as const;
const pageFile = (reader: string, p: number) => join(RAW, reader, `p${String(p).padStart(3, '0')}.txt`);

const FA = '۰۱۲۳۴۵۶۷۸۹';
const faNum = (s: string | number) => String(s).replace(/\d/g, d => FA[+d]);

/**
 * Same letters, one encoding: readers differ in whether they write Arabic ي ك ى and Arabic-Indic digits or the
 * Persian forms, which is not a difference in reading. Everything is stored in the Persian forms.
 */
export function persianForms(s: string): string {
  // Khana writes � for a mark it could not decode: that word is unreadable, not a reading to offer people.
  s = s.split(/\s+/).map(w => w.includes('\uFFFD') ? '[؟]' : w).join(' ');
  return s.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ى/g, 'ی')
    .replace(/[٠-٩]/g, c => FA[c.charCodeAt(0) - 0x660]).replace(/\s+/g, ' ').trim();
}

function readerLines(reader: string, p: number, boxes: number): string[] | null {
  const f = pageFile(reader, p);
  if (!existsSync(f)) return null;
  const lines = readFileSync(f, 'utf8').split('\n').map(persianForms).filter(Boolean);
  // A reader that got stuck repeating itself (Gemini on page 224: one line 50 times) is left out for that page.
  // Repeated lines alone are no sign: Dehkhoda's verses have refrains. Far more lines than the page has is.
  if (lines.length > 1.5 * boxes + 10) {
    console.log(`  p${p}: ${reader} has ${lines.length} lines for ${boxes} boxes; left out as stuck`);
    return null;
  }
  return lines;
}

// ---- Issues, from the printed running heads ----

const latin = (s: string) => s.replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6F0)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660));

function header(p: number): { issue?: string; page?: number } {
  for (const reader of ['claude', 'gemini']) {
    const f = pageFile(reader, p);
    if (!existsSync(f)) continue;
    const head = latin(readFileSync(f, 'utf8').split('\n').slice(0, 10).join(' '));
    const issue = head.match(/شمار[هة]\S*\s*(\d+(?:\s*و\s*\d+)?)/)?.[1]?.replace(/\s*و\s*/, '-');
    const page = head.match(/صفح[هة]\S*\s*(\d+)/)?.[1];
    if (issue || page) return { issue, page: page ? +page : /نُفِخَ|نفخ/.test(head) ? 1 : undefined };
  }
  return {};
}

interface PageInfo { page: number; part: string; partLabel: string; partPage: number; label: string }

/**
 * An issue starts on every page printed "page 1"; its number is the one most of its pages print (single running
 * heads are misprinted, e.g. scan page 108 says issue 11 inside issue 12). Pages within an issue are counted by
 * position. After issue 32 the numbering restarts: the three issues printed in Yverdon in 1909.
 */
export function issues(): PageInfo[] {
  const heads = new Map<number, ReturnType<typeof header>>();
  for (let p = FIRST_PAGE; p <= LAST_PAGE; p++) heads.set(p, header(p));
  const runs: number[][] = [];
  for (let p = FIRST_PAGE; p <= LAST_PAGE; p++) {
    if (heads.get(p)!.page === 1 || runs.length === 0) runs.push([p]); else runs.at(-1)!.push(p);
  }
  const out: PageInfo[] = [];
  let yverdon = false, last = 0;
  for (const run of runs) {
    const votes = new Map<string, number>();
    for (const p of run) { const i = heads.get(p)!.issue; if (i) votes.set(i, (votes.get(i) ?? 0) + 1); }
    const issue = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!issue) throw new Error(`no issue number found for scan pages ${run[0]}-${run.at(-1)}`);
    const first = +issue.split('-')[0];
    if (first < last) yverdon = true;
    if (first !== last + 1 && !(yverdon && first === 1 && last > 1)) {
      throw new Error(`issue ${issue} at scan page ${run[0]} does not follow issue ${last}`);
    }
    last = +issue.split('-').at(-1)!;
    run.forEach((p, i) => {
      const part = yverdon ? `y${issue}` : issue;
      const num = faNum(issue.replace('-', ' و '));
      const partLabel = `${yverdon ? 'ایوردون، ' : ''}شمارهٔ ${num}`;
      out.push({ page: p, part, partLabel, partPage: i + 1, label: `${partLabel}، صفحهٔ ${faNum(i + 1)}` });
    });
  }
  // The held-out set, checked both ways: those issues on exactly those pages, and those pages in those issues.
  for (const [part, pages] of Object.entries(HELD_OUT)) {
    const got = out.filter(x => x.part === part).map(x => x.page);
    if (got.join() !== pages.join()) throw new Error(`held-out issue ${part} came out on pages ${got.join()}, expected ${pages.join()}`);
  }
  return out;
}

// ---- Lines ----

interface K5Line { i: number; box: Box; text: string; img: string }

interface LineOut {
  page: string; part: string; part_label: string; part_page: number; page_label: string;
  line: string; image?: string; readings: Record<string, string>; suggested: string;
}

function suggest(readings: Record<string, string>): string {
  const groups = new Map<string, string[]>();
  for (const r of READERS) {
    const t = readings[r];
    if (!t) continue;
    const k = lettersKey(t);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  // Largest group wins; ties go to the group with the better first reader. Its best reader's text is suggested.
  const best = [...groups.values()].sort((a, b) =>
    b.length - a.length || READERS.indexOf(a[0] as any) - READERS.indexOf(b[0] as any))[0];
  return best ? readings[best[0]] : '';
}

function writeAtomic(file: string, content: string | Buffer) {
  writeFileSync(file + '.tmp', content);
  renameSync(file + '.tmp', file);
}

export function prepare(): { pages: number; lines: number; withImage: number; byReaders: Record<string, number> } {
  const pages = issues();
  mkdirSync(join(OUT, 'images'), { recursive: true });
  const all: LineOut[] = [];
  const byReaders: Record<string, number> = {};

  for (const info of pages) {
    const p = info.page;
    const k5: K5Line[] = JSON.parse(readFileSync(join(RAW, 'khana-k5', `k5_p${p}.json`), 'utf8'));
    const boxTexts = k5.map(l => persianForms(l.text));
    const readings: Record<string, string>[] = k5.map((_, i) => ({ 'khana-k5': boxTexts[i] }));
    const order: (number | null)[] = new Array(k5.length).fill(null);
    let primary: { reader: string; lines: string[]; unmatched: number[] } | null = null;

    for (const reader of READERS.filter(r => r !== 'khana-k5')) {
      const lines = readerLines(reader, p, k5.length);
      if (!lines) continue;
      const m = matchLines(boxTexts, k5.map(l => l.box), lines);
      m.text.forEach((t, i) => { if (t) readings[i][reader] = t; });
      if (!primary) {
        primary = { reader, lines, unmatched: m.unmatched };
        m.order.forEach((o, i) => { order[i] = o; });
      }
    }

    // Reading order: the primary reader's. A box it did not match goes after the nearest box above it in the
    // same column that has a place; failing that, by position on the page.
    const key: number[] = order.map(o => o ?? NaN);
    const byY = k5.map((_, i) => i).sort((a, b) => k5[a].box[1] - k5[b].box[1]);
    for (const i of byY) {
      if (!Number.isNaN(key[i])) continue;
      const [x0, , x1] = k5[i].box;
      const above = byY.filter(j => !Number.isNaN(key[j]) && k5[j].box[1] < k5[i].box[1] &&
        Math.min(x1, k5[j].box[2]) - Math.max(x0, k5[j].box[0]) > 0);
      key[i] = above.length ? key[above.at(-1)!] + 0.01 : (primary ? -1 + k5[i].box[1] / 1e5 : k5[i].box[1]);
    }

    const pageLines: { key: number; line: LineOut }[] = [];
    k5.forEach((l, i) => {
      const ref = `p${p}-${String(l.i).padStart(3, '0')}`;
      const image = `images/${ref}.jpg`;
      if (!existsSync(join(OUT, image))) writeAtomic(join(OUT, image), Buffer.from(l.img, 'base64'));
      const r = readings[i];
      const n = Object.keys(r).filter(k => r[k]).length;
      byReaders[n] = (byReaders[n] ?? 0) + 1;
      pageLines.push({ key: key[i], line: { page: `p${p}`, part: info.part, part_label: info.partLabel, part_page: info.partPage, page_label: info.label,
        line: ref, image, readings: r, suggested: suggest(r) } });
    });
    // Lines the primary reader saw that no box holds: kept as text (no image, so never a question).
    for (const u of primary?.unmatched ?? []) {
      const text = primary!.lines[u];
      pageLines.push({ key: u, line: { page: `p${p}`, part: info.part, part_label: info.partLabel, part_page: info.partPage, page_label: info.label,
        line: `p${p}-m${String(u).padStart(3, '0')}`, readings: { [primary!.reader]: text }, suggested: text } });
    }
    pageLines.sort((a, b) => a.key - b.key);
    all.push(...pageLines.map(x => x.line));
  }

  writeAtomic(join(OUT, 'lines.jsonl'), all.map(l => JSON.stringify(l)).join('\n') + '\n');
  if (!existsSync(join(OUT, 'book.json'))) {
    writeAtomic(join(OUT, 'book.json'), JSON.stringify({
      id: 'sur-esrafil',
      title_fa: 'صور اسرافیل',
      title_en: 'Sur-e Esrafil',
      about_fa: 'روزنامهٔ میرزا جهانگیرخان و دهخدا: تهران ۱۲۸۶ تا ۱۲۸۷ خورشیدی، و سه شمارهٔ ایوردون سوئیس در ۱۲۸۸',
      rights_note: 'صور اسرافیل در سال‌های ۱۲۸۶ تا ۱۲۸۸ خورشیدی (۱۹۰۷–۱۹۰۹) منتشر شد و از دیرباز در مالکیت عمومی است. اینجا فقط سطرهای جداشده از اسکن نشان داده می‌شوند، برای بازخوانی همگانی.',
      takedown_contact: '',
      answers_needed: 2,
      answers_max: 3,
      ask_spacing: false,
      held_out_parts: Object.keys(HELD_OUT),
      open_parts: Object.keys(HELD_OUT),   // the held-out issues are opened first (the owner's choice)
    }, null, 2) + '\n');
  }
  return { pages: pages.length, lines: all.length, withImage: all.filter(l => l.image).length, byReaders };
}

if (import.meta.main) {
  const r = prepare();
  console.log(r, '→', OUT);
}
