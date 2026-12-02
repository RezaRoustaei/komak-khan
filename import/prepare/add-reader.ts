// Adds one more reader's whole-page texts to a book folder that is already prepared, without touching anything else:
//
//   node import/prepare/add-reader.ts <book id> <reader> <page texts dir>      align page by page (save points)
//   node import/prepare/add-reader.ts <book id> <reader> <page texts dir> --write   then put them into lines.jsonl
//
// e.g. node import/prepare/add-reader.ts sur-esrafil fable "$KOMAK_DATA/import/sur-esrafil/readings/fable"
//
// The page texts are p<page>.txt, one printed line per text line in reading order (the same order lines.jsonl keeps
// within a page: running head, then column by column). They are lined up with the rows of each page in order, so a
// reader line can only go to a row after the rows before it; one reader line may cover 2-4 rows in a row (a running
// head the line finder cut up) and one row may take 2-3 reader lines (both halves of a verse in one box). What the
// ordered pass leaves is offered once more by content alone, with a stricter bar, since a few rows sit out of order
// (boxes no earlier reader matched are placed by position).
//
// Each page's result is saved to $KOMAK_DATA/import/<book>/add-<reader>/p<page>.json as it is made, so a restart
// skips pages already done (delete a page's file to redo it). --write backs up lines.jsonl once, then replaces it in
// one step with readings[<reader>] set on every matched row, verbatim (only spaces trimmed). "suggested" is not touched.

import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../../shared/env.ts';
import { lettersKey } from '../../shared/persian.ts';
import { bigrams as letterPairs, similarity, splitAcross } from './match.ts';

// Punctuation is left out of the comparison: «است ،» and «است .» are the same line, and on short lines a comma
// would otherwise weigh as much as a letter.
const bigrams = (s: string) => letterPairs(s.replace(/[^\p{L}\p{N}\s]/gu, ''));

export interface Row { page: string; line: string; image?: string; readings: Record<string, string>; suggested: string }

export interface PageAlignment {
  page: string;
  /** Row id → the reader's text for it. */
  text: Record<string, string>;
  /** How each row was matched: "1" one line, "n" several lines, "split" a piece of one line, "late" second pass. */
  how: Record<string, string>;
  /** Reader lines that went to no row, by index into the page's lines. */
  leftover: number[];
  lines: number;
}

const MIN = 0.45, MIN_SHORT = 0.75, MIN_RATIO = 0.6;   // as in match.ts: below these a pair is likely chance
const LATE_MIN = 0.6;                                   // the unordered second pass must be clearly right

const len = (s: string) => lettersKey(s.replace(/[^\p{L}\p{N}\s]/gu, '')).length;
function fits(a: string, b: string, s: number, min = MIN): boolean {
  const la = len(a), lb = len(b);
  if (Math.min(la, lb) / Math.max(la, lb, 1) < MIN_RATIO) return false;
  return s >= (Math.min(la, lb) < 6 ? Math.max(min, MIN_SHORT) : min);
}

/** The row texts worth comparing with: every reading it has (Khana's alone is often noise, but sometimes all there is). */
const rowTexts = (r: Row) => [...new Set(Object.values(r.readings).filter(t => t.trim()))];

/** Best similarity of a text to any of a row's readings, or 0 when none fits. */
function score(r: Row, text: string, min = MIN): number {
  const b = bigrams(text);
  let best = 0;
  for (const t of rowTexts(r)) {
    const s = similarity(bigrams(t), b);
    if (s > best && fits(t, text, s, min)) best = s;
  }
  return best;
}

export function alignPage(rows: Row[], lines: string[]): PageAlignment {
  const n = rows.length, m = lines.length;
  const text: Record<string, string> = {}, how: Record<string, string> = {};
  const src: Record<string, number> = {};   // row → the one reader line it holds (whole or a share of it)
  // Ordered pass: best total over a monotonic path. A match is worth (similarity - MIN) weighted by its length, so a
  // long sure line outweighs two short chance ones; skipping a row or a line costs nothing.
  type Step = { di: number; dj: number; v: number };
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(-Infinity));
  const back: (Step | null)[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));
  best[0][0] = 0;
  const weight = (s: number, t: string) => (s - MIN + 0.05) * Math.sqrt(Math.max(len(t), 1));
  const gain = new Map<string, number>();
  const pairGain = (i: number, j: number, di: number, dj: number): number => {
    const k = `${i},${j},${di},${dj}`;
    if (gain.has(k)) return gain.get(k)!;
    let g = -Infinity;
    if (di === 1) {
      const joined = lines.slice(j, j + dj).join(' ');
      const s = score(rows[i], joined) - (dj > 1 ? 0.05 : 0);
      if (s > MIN - 0.0001 && s > 0) g = weight(s, joined);
    } else {
      // Several rows in a row against one line: a line cut into boxes. Compare with the boxes' texts joined.
      // Each box's share must still look like that box, so a stray box (an ornament) is never part of the run.
      const parts = rows.slice(i, i + di);
      const joinedRows = parts.map(boxText).join(' ');
      const s = similarity(bigrams(joinedRows), bigrams(lines[j])) - 0.05;
      if (fits(joinedRows, lines[j], s) && parts.every(r => r.image)) {
        // Ties go to the run with more boxes: a box left out of its own running head finds no other line.
        if (shareOut(parts, lines[j])) g = weight(s, lines[j]) + 0.02 * di;
      }
    }
    gain.set(k, g);
    return g;
  };
  const steps: [number, number][] = [[1, 1], [1, 2], [1, 3], [2, 1], [3, 1], [4, 1]];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const cur = best[i][j];
      if (cur === -Infinity) continue;
      const relax = (ni: number, nj: number, v: number, st: Step) => {
        if (v > best[ni][nj]) { best[ni][nj] = v; back[ni][nj] = st; }
      };
      if (i < n) relax(i + 1, j, cur, { di: 1, dj: 0, v: 0 });
      if (j < m) relax(i, j + 1, cur, { di: 0, dj: 1, v: 0 });
      for (const [di, dj] of steps) {
        if (i + di > n || j + dj > m) continue;
        const g = pairGain(i, j, di, dj);
        if (g > -Infinity) relax(i + di, j + dj, cur + g, { di, dj, v: g });
      }
    }
  }
  const usedLine = new Set<number>();
  for (let i = n, j = m; i > 0 || j > 0;) {
    const st = back[i][j]!;
    const i0 = i - st.di, j0 = j - st.dj;
    if (st.di && st.dj) {
      if (st.di === 1) {
        text[rows[i0].line] = lines.slice(j0, j).join(' ');
        how[rows[i0].line] = st.dj === 1 ? '1' : 'n';
        if (st.dj === 1) src[rows[i0].line] = j0;
      } else {
        const parts = shareOut(rows.slice(i0, i), lines[j0])!;
        rows.slice(i0, i).forEach((r, k) => { text[r.line] = parts[k]; how[r.line] = 'split'; src[r.line] = j0; });
      }
      for (let x = j0; x < j; x++) usedLine.add(x);
    }
    i = i0; j = j0;
  }
  // Second pass, by content alone: leftover lines (or 2-3 consecutive ones: a row of verse whose rows sit out of
  // order, p224) against leftover rows, best pairs first, one to one.
  const cand: { r: number; ls: number[]; s: number }[] = [];
  rows.forEach((r, ri) => {
    if (text[r.line] !== undefined) return;
    for (let li = 0; li < m; li++) {
      for (let k = 1; k <= 3 && li + k <= m; k++) {
        const ls = Array.from({ length: k }, (_, x) => li + x);
        if (ls.some(x => usedLine.has(x))) break;
        const s = score(r, ls.map(x => lines[x]).join(' '), LATE_MIN) - (k > 1 ? 0.05 : 0);
        if (s >= LATE_MIN - 0.05 && s > 0) cand.push({ r: ri, ls, s });
      }
    }
  });
  cand.sort((a, b) => b.s - a.s);
  for (const c of cand) {
    const id = rows[c.r].line;
    if (text[id] !== undefined || c.ls.some(x => usedLine.has(x))) continue;
    text[id] = c.ls.map(x => lines[x]).join(' '); how[id] = 'late'; c.ls.forEach(x => usedLine.add(x));
    if (c.ls.length === 1) src[id] = c.ls[0];
  }
  repairSplits(rows, lines, usedLine, src, text, how);
  return { page: rows[0]?.page ?? '', text, how, leftover: lines.map((_, i) => i).filter(i => !usedLine.has(i)), lines: m };
}

const bestReading = (r: Row) => r.readings.claude ?? r.readings.gemini ?? r.suggested;
/**
 * What a box holds, for sharing a line out among boxes: the line finder's own reading follows the box's edges even
 * where its letters are poor, while a reader may have put a neighbouring box's words into it (an issue number
 * read together with the verse beside it).
 */
const boxText = (r: Row) => len(r.readings['khana-k5'] ?? '') >= 2 ? r.readings['khana-k5'] : bestReading(r);

/**
 * Shares a line's words out among boxes in reading order, guided once by the boxes' own texts and once by the
 * readers' (a stray letter in the line finder's text can pull a word into the wrong box); the sharing whose every
 * share looks like its box most wins. Null when neither fits every box.
 */
function shareOut(boxes: Row[], line: string): string[] | null {
  let best: { parts: string[]; total: number } | null = null;
  for (const guide of [boxText, bestReading]) {
    const parts = splitAcross(boxes.map(guide), line);
    const scores = boxes.map((r, k) => parts[k] ? score(r, parts[k]) : 0);
    if (scores.some(x => x <= 0)) continue;
    const total = scores.reduce((a, b) => a + b, 0);
    if (!best || total > best.total) best = { parts, total };
  }
  return best?.parts ?? null;
}

/** Where in a line's words a row's text sits best: the word window most like it, if it is clearly there. */
function windowIn(r: Row, ws: string[]): { at: number; s: number } | null {
  let best: { at: number; s: number } | null = null;
  const n = boxText(r).split(' ').length;
  for (let w = Math.max(1, n - 1); w <= n + 1; w++) {
    for (let at = 0; at + w <= ws.length; at++) {
      const s = score(r, ws.slice(at, at + w).join(' '), LATE_MIN);
      if (s > 0 && (!best || s > best.s)) best = { at, s };
    }
  }
  return best;
}

/**
 * A line the line finder cut into boxes that are not next to each other in the rows (on issue openings a stray box
 * sits between the issue number, the verse and the page number): the whole line went to one box. Each row still
 * unmatched whose text is clearly a piece of such a line joins it, and the line is shared out again in word order.
 * The new split is kept only if every box's share still looks like that box.
 */
function repairSplits(rows: Row[], lines: string[], usedLine: Set<number>, src: Record<string, number>,
                      text: Record<string, string>, how: Record<string, string>) {
  const free = () => rows.filter(r => r.image && text[r.line] === undefined);
  if (!free().length) return;
  const pos = new Map(rows.map((r, i) => [r.line, i]));
  const NEAR = 4;
  // Every reader line with the rows that hold it (none, if all of its boxes sat apart from each other).
  const holders = new Map<number, Row[]>();
  for (const r of rows) if (src[r.line] !== undefined) holders.set(src[r.line], [...(holders.get(src[r.line]) ?? []), r]);
  for (let j = 0; j < lines.length; j++) {
    const held = holders.get(j) ?? [];
    if (!held.length && usedLine.has(j)) continue;   // part of a multi-line match
    const ws = lines[j].split(' ');
    // Only boxes near the line's other boxes in the page's order: the same words («برای ازدیاد») recur down a page.
    const near = (u: Row, others: Row[]) => others.some(h => Math.abs(pos.get(u.line)! - pos.get(h.line)!) <= NEAR);
    let joiners = free().filter(u => len(boxText(u)) < len(lines[j]) * 0.7 && (!held.length || near(u, held)))
      .map(u => ({ u, w: windowIn(u, ws) })).filter(x => x.w !== null);
    if (!held.length) joiners = joiners.filter(x => near(x.u, joiners.filter(y => y !== x).map(y => y.u)));
    if (!joiners.length || (!held.length && joiners.length < 2)) continue;
    const group = [...joiners];
    let ok = true;
    for (const h of held) { const w = windowIn(h, ws); if (!w) { ok = false; break; } group.push({ u: h, w }); }
    if (!ok) continue;
    group.sort((a, b) => a.w!.at - b.w!.at);
    if (new Set(group.map(g => g.w!.at)).size !== group.length) continue;
    const parts = shareOut(group.map(g => g.u), lines[j]);
    if (!parts) continue;
    group.forEach((g, k) => { text[g.u.line] = parts[k]; how[g.u.line] = 'split'; src[g.u.line] = j; });
    usedLine.add(j);
  }
}

/** A reader's page as lines: blank lines (block breaks) dropped, spaces trimmed and collapsed, nothing else changed. */
export function pageLines(file: string): string[] {
  return readFileSync(file, 'utf8').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function writeAtomic(file: string, content: string) {
  writeFileSync(file + '.tmp', content);
  renameSync(file + '.tmp', file);
}

if (import.meta.main) {
  const [id, reader, srcDir] = process.argv.slice(2);
  if (!id || !reader || !srcDir) {
    console.error('usage: node import/prepare/add-reader.ts <book id> <reader> <page texts dir> [--write]');
    process.exit(1);
  }
  const linesFile = dataDir('books', id, 'lines.jsonl');
  const work = dataDir('import', id, `add-${reader}`);
  mkdirSync(work, { recursive: true });
  const all: Row[] = readFileSync(linesFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const byPage = new Map<string, Row[]>();
  for (const r of all) byPage.set(r.page, [...(byPage.get(r.page) ?? []), r]);

  let done = 0, skipped = 0;
  for (const [page, rows] of byPage) {
    const src = join(srcDir, `${page}.txt`);
    const out = join(work, `${page}.json`);
    if (!existsSync(src)) continue;
    if (existsSync(out)) { skipped++; continue; }
    writeAtomic(out, JSON.stringify(alignPage(rows, pageLines(src))));
    done++;
  }
  console.log(`aligned ${done} pages, ${skipped} already done → ${work}`);

  const results = new Map<string, PageAlignment>();
  for (const f of readdirSync(work).filter(f => /^p\d+\.json$/.test(f))) {
    const a: PageAlignment = JSON.parse(readFileSync(join(work, f), 'utf8'));
    results.set(a.page, a);
  }
  const howCount: Record<string, number> = {};
  let matched = 0, unmatched = 0, unmatchedImage = 0, leftover = 0, readerLines = 0;
  for (const [page, rows] of byPage) {
    const a = results.get(page);
    if (!a) continue;
    readerLines += a.lines; leftover += a.leftover.length;
    for (const r of rows) {
      if (a.text[r.line] !== undefined) { matched++; howCount[a.how[r.line]] = (howCount[a.how[r.line]] ?? 0) + 1; }
      else { unmatched++; if (r.image) unmatchedImage++; }
    }
  }
  console.log({ pages: results.size, rowsMatched: matched, how: howCount, rowsUnmatched: unmatched,
    unmatchedWithImage: unmatchedImage, readerLines, readerLinesLeftOver: leftover });

  if (process.argv.includes('--write')) {
    const backup = `${linesFile}.before-${reader}`;
    if (!existsSync(backup)) copyFileSync(linesFile, backup);
    for (const r of all) {
      const t = results.get(r.page)?.text[r.line];
      if (t !== undefined && t !== '') r.readings[reader] = t;
    }
    writeAtomic(linesFile, all.map(l => JSON.stringify(l)).join('\n') + '\n');
    console.log(`wrote ${linesFile} (backup: ${backup})`);
  }
}
