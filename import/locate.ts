// Where the words of a line are, found by reading the line image with Tesseract (Persian model), for the boxes.
//
// Splitting the ink by letter counts (box.ts) put boxes on the wrong word or half a word in old print, where gaps
// inside a word are as wide as gaps between words (owner, 2026-12-07; DECISIONS 79). Tesseract reads the line and
// says where each word it read sits. Its reading of old print is poor, but close enough to match our words by
// their letters, and the words around a doubtful one are words every machine agreed on, which it usually finds.
// So a doubtful word's box is the space between its two neighbours, wherever both were found: exact by
// construction, whatever the gaps. Where they were not, the question shows the whole line instead of a box.
//
// Needs `tesseract` on the PATH and fas.traineddata in $KOMAK_DATA/tessdata (DEPLOY.md). Each line's result is
// kept in $KOMAK_DATA/build/<id>/tess/<line>.tsv, so a stopped build does not read a line twice.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { lettersKey } from '../shared/persian.ts';

export interface TessWord { text: string; x0: number; x1: number }
export interface Located { x0: number; x1: number; found: boolean }

/** Tesseract's words for a line image, right to left, read once and kept in `cacheFile`. */
export function tessWords(imageFile: string, cacheFile: string, tessdata: string): TessWord[] {
  if (!existsSync(cacheFile)) {
    let tsv = '';
    try {
      tsv = execFileSync('tesseract', [imageFile, 'stdout', '-l', 'fas', '--psm', '7', '-c', 'tessedit_create_tsv=1'],
        { env: { ...process.env, TESSDATA_PREFIX: tessdata }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    } catch { tsv = ''; }   // an unreadable line: no words, the questions show the whole line
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile + '.tmp', tsv);
    renameSync(cacheFile + '.tmp', cacheFile);
  }
  return parseTsv(readFileSync(cacheFile, 'utf8'));
}

export function parseTsv(tsv: string): TessWord[] {
  const out: TessWord[] = [];
  for (const row of tsv.split('\n')) {
    const f = row.split('\t');
    if (f[0] !== '5' || f.length < 12 || !f[11].trim()) continue;
    const left = Number(f[6]), width = Number(f[8]);
    out.push({ text: f[11].trim(), x0: left, x1: left + width - 1 });
  }
  return out.sort((a, b) => b.x1 - a.x1);
}

function editDistance(a: string, b: string): number {
  const A = [...a], B = [...b];
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= B.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[B.length];
}

/** 0 same letters … 1 nothing alike, with the dots ignored: Tesseract loses dots on old print more than shapes. */
const SKELETON: Record<string, string> = {
  'ب': 'ب', 'پ': 'ب', 'ت': 'ب', 'ث': 'ب', 'ن': 'ب', 'ی': 'ب', 'ي': 'ب', 'ئ': 'ب', 'ج': 'ح', 'چ': 'ح', 'خ': 'ح',
  'د': 'د', 'ذ': 'د', 'ر': 'ر', 'ز': 'ر', 'ژ': 'ر', 'س': 'س', 'ش': 'س', 'ص': 'ص', 'ض': 'ص', 'ط': 'ط', 'ظ': 'ط',
  'ع': 'ع', 'غ': 'ع', 'ف': 'ف', 'ق': 'ف', 'ک': 'ک', 'گ': 'ک', 'ك': 'ک',
};
const skeleton = (s: string) => [...lettersKey(s)].map(c => SKELETON[c] ?? c).join('');
function distance(a: string, b: string): number {
  const x = skeleton(a), y = skeleton(b);
  const n = Math.max(x.length, y.length);
  return n === 0 ? 1 : editDistance(x, y) / n;
}

/** Words with no letters or digits (a full stop, a bracket) cannot anchor a box, and may sit inside one. */
const hasLetters = (w: string) => /[ؠ-يپ-ۓ۰-۹٠-٩0-9]/.test(w);

const FOUND = 0.5;   // at most this far apart (dots aside) and a word counts as found

/**
 * Lines our words up with Tesseract's, right to left, allowing one of ours to be two of its (it splits words at
 * wide gaps) and two of ours to be one of its; either side may have words the other lacks (ornaments, misses).
 */
export function locate(pivot: string[], tess: TessWord[]): Located[] {
  const n = pivot.length, m = tess.length;
  const INF = Number.MAX_VALUE;
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(INF));
  const back: [number, number][][] = Array.from({ length: n + 1 }, () => new Array(m + 1));
  cost[0][0] = 0;
  const steps: [number, number][] = [[1, 1], [1, 0], [0, 1], [1, 2], [2, 1]];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    if (cost[i][j] === INF) continue;
    for (const [di, dj] of steps) {
      const ni = i + di, nj = j + dj;
      if (ni > n || nj > m) continue;
      const ours = pivot.slice(i, ni).join(''), theirs = tess.slice(j, nj).map(t => t.text).join('');
      const c = cost[i][j] + (di && dj ? 1.4 * distance(ours, theirs) + (di + dj > 2 ? 0.15 : 0) : 0.8);
      if (c < cost[ni][nj]) { cost[ni][nj] = c; back[ni][nj] = [i, j]; }
    }
  }
  const out: Located[] = pivot.map(() => ({ x0: 0, x1: 0, found: false }));
  for (let i = n, j = m; i > 0 || j > 0;) {
    const [pi, pj] = back[i][j];
    if (i > pi && j > pj) {
      const ts = tess.slice(pj, j), ours = pivot.slice(pi, i);
      const x0 = Math.min(...ts.map(t => t.x0)), x1 = Math.max(...ts.map(t => t.x1));
      const found = ours.every(hasLetters) && distance(ours.join(''), ts.map(t => t.text).join('')) <= FOUND;
      if (ours.length === 1) out[pi] = { x0, x1, found };
      else {
        // Two of ours in one of its: split by letter count, and neither is certain enough to anchor.
        const [a, b] = ours.map(w => Math.max(1, [...lettersKey(w)].length));
        const cut = Math.round(x1 - (x1 - x0) * a / (a + b));
        out[pi] = { x0: cut, x1, found: false };
        out[pi + 1] = { x0, x1: cut, found: false };
      }
    }
    i = pi; j = pj;
  }
  return out;
}

/**
 * The box for our words [from, to): the space between the nearest found word to the right and the nearest found
 * word to the left. `sure` is false when a side has no found neighbour before the line's end, or the space is
 * implausibly narrow or wide for the words in it; the question then shows the whole line instead.
 */
export function doubtBox(pivot: string[], loc: Located[], from: number, to: number, h: number, ink: { left: number; right: number }):
    { x0: number; x1: number; sure: boolean } {
  let r = from - 1; while (r >= 0 && !(loc[r].found)) r--;
  let l = to; while (l < pivot.length && !(loc[l].found)) l++;
  // Every word between the anchors must be in the box: a skipped neighbour that was not found is part of the
  // space too, so the box is only sure when the anchors are the words right next to the doubtful ones (letterless
  // words such as a full stop aside).
  const between = (a: number, b: number) => pivot.slice(a, b).every(w => !hasLetters(w));
  const rightOk = r === -1 ? from === 0 : between(r + 1, from);
  const leftOk = l === pivot.length ? to === pivot.length : between(to, l);
  const pad = Math.max(2, Math.round(h * 0.06));
  const x1 = r >= 0 ? loc[r].x0 - pad : ink.right + pad;
  const x0 = l < pivot.length ? loc[l].x1 + pad : ink.left - pad;
  const letters = pivot.slice(from, to).reduce((s, w) => s + [...lettersKey(w)].length, 0);
  const width = x1 - x0;
  // Old print runs about 0.35 to 0.9 line-heights per letter; far outside that, something is off.
  const plausible = width > 0.2 * h * Math.max(1, letters) && width < 1.4 * h * Math.max(1, letters) + h;
  // At a line's end the anchor is the ink's edge, which may be an ornament: only sure if the word itself was found.
  const endsOk = (r >= 0 || pivot.slice(from, to).every((_, k) => loc[from + k].found)) &&
                 (l < pivot.length || pivot.slice(from, to).every((_, k) => loc[from + k].found));
  if (!(r >= 0 && l < pivot.length) && endsOk) {
    // An end of the line: use the doubtful words' own place on that side.
    const own = loc.slice(from, to);
    return { x0: l < pivot.length ? x0 : Math.min(...own.map(o => o.x0)) - pad, x1: r >= 0 ? x1 : Math.max(...own.map(o => o.x1)) + pad, sure: rightOk && leftOk && plausible };
  }
  return { x0, x1, sure: rightOk && leftOk && endsOk && plausible };
}

/** Where to cut a long line in two without splitting a word: the middle of each gap between two words Tesseract
 *  read next to each other. */
export function wordGaps(tess: TessWord[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < tess.length; i++) if (tess[i + 1].x1 < tess[i].x0) out.push((tess[i + 1].x1 + tess[i].x0) / 2);
  return out;
}
