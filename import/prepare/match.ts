// Matches a reader's page text (lines in reading order) to line boxes found on the page (e.g. Khana's), by content.
//
// Line finders and readers often order a multi-column page differently (Khana goes row by row across the columns,
// the LLM readers column by column), so matching cannot follow order. Every pair is scored by how many letter pairs
// the two texts share; the best pairs are taken first, one-to-one, and weak or very unequal pairs are left out.
// A line finder also cuts some printed lines into several boxes (a running head: issue, title, page), so a reader
// line left over may then match a run of boxes side by side in one row, its words divided between them; and the
// other way round, a box may hold two reader lines (a verse's two halves).

import { lettersKey, words } from '../../shared/persian.ts';
import { alignWords } from '../align.ts';

const bigramCache = new Map<string, Map<string, number>>();

/** Letter pairs of a text (cached: the same row texts are compared with many lines). */
export function bigrams(s: string): Map<string, number> {
  const hit = bigramCache.get(s);
  if (hit) return hit;
  const k = [...lettersKey(s)];
  const m = new Map<string, number>();
  for (let i = 0; i + 1 < k.length; i++) { const b = k[i] + k[i + 1]; m.set(b, (m.get(b) ?? 0) + 1); }
  if (k.length === 1) m.set(k[0], 1);
  if (bigramCache.size > 200_000) bigramCache.clear();
  bigramCache.set(s, m);
  return m;
}

/** Dice similarity of letter pairs, 0..1, ignoring marks, spacing and letter forms. */
export function similarity(a: Map<string, number>, b: Map<string, number>): number {
  let na = 0, nb = 0, both = 0;
  for (const v of a.values()) na += v;
  for (const v of b.values()) nb += v;
  if (na === 0 || nb === 0) return 0;
  for (const [g, v] of a) { const w = b.get(g); if (w) both += Math.min(v, w); }
  return (2 * both) / (na + nb);
}

export type Box = [number, number, number, number];   // x0, y0, x1, y1 in page pixels

export interface MatchResult {
  /** For each box, the reader's text for it, or null when nothing matched. */
  text: (string | null)[];
  /** For each box, where its text sits in the reader's order (line index, fractional inside a split line). */
  order: (number | null)[];
  /** Reader lines no box matched, by index. */
  unmatched: number[];
}

const MIN_SCORE = 0.45;        // below this, a pair is more likely chance than the same line
const MIN_SCORE_SHORT = 0.75;  // lines of a few letters match by chance easily
const MIN_LENGTH_RATIO = 0.6;  // a box with half a line's letters is a piece of it, not the line

function fits(a: string, b: string, s: number): boolean {
  const la = lettersKey(a).length, lb = lettersKey(b).length;
  if (Math.min(la, lb) / Math.max(la, lb, 1) < MIN_LENGTH_RATIO) return false;
  return s >= (Math.min(la, lb) < 6 ? MIN_SCORE_SHORT : MIN_SCORE);
}

export function matchLines(boxTexts: string[], boxes: Box[], reader: string[]): MatchResult {
  const B = boxTexts.map(bigrams), R = reader.map(bigrams);
  const text: (string | null)[] = new Array(boxTexts.length).fill(null);
  const order: (number | null)[] = new Array(boxTexts.length).fill(null);
  const usedR = new Set<number>();

  // 1. One box against one reader line, or against 2-3 consecutive reader lines (the two halves of a verse side
  //    by side are one box to a line finder, two lines to a reader). All in one pool: the best score wins.
  const cand: { b: number; rs: number[]; s: number }[] = [];
  for (let b = 0; b < boxTexts.length; b++) {
    for (let r = 0; r < reader.length; r++) {
      for (let n = 1; n <= 3 && r + n <= reader.length; n++) {
        const rs = Array.from({ length: n }, (_, k) => r + k);
        const joined = rs.map(x => reader[x]).join(' ');
        const s = similarity(B[b], n === 1 ? R[r] : bigrams(joined));
        // A run must beat chance clearly: it is longer, so it shares more letter pairs by accident.
        if (fits(boxTexts[b], joined, s - (n > 1 ? 0.05 : 0))) cand.push({ b, rs, s: s - (n > 1 ? 0.05 : 0) });
      }
    }
  }
  cand.sort((x, y) => y.s - x.s);
  for (const c of cand) {
    if (text[c.b] !== null || c.rs.some(x => usedR.has(x))) continue;
    text[c.b] = c.rs.map(x => reader[x]).join(' '); order[c.b] = c.rs[0];
    for (const x of c.rs) usedR.add(x);
  }

  // 2. A leftover reader line against runs of 2-4 leftover boxes in one row, right to left.
  const free = () => boxTexts.map((_, i) => i).filter(i => text[i] === null);
  const sameRow = (a: Box, b: Box) => {
    const overlap = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return overlap > 0.5 * Math.min(a[3] - a[1], b[3] - b[1]);
  };
  const groupCand: { r: number; group: number[]; s: number }[] = [];
  const freeBoxes = free();
  for (let r = 0; r < reader.length; r++) {
    if (usedR.has(r)) continue;
    for (const start of freeBoxes) {
      const row = freeBoxes.filter(i => sameRow(boxes[i], boxes[start])).sort((a, b) => boxes[b][0] - boxes[a][0]);
      const at = row.indexOf(start);
      for (let n = 2; n <= 4 && at + n <= row.length; n++) {
        const group = row.slice(at, at + n);
        const joined = group.map(i => boxTexts[i]).join(' ');
        const s = similarity(bigrams(joined), R[r]);
        if (fits(joined, reader[r], s)) groupCand.push({ r, group, s });
      }
    }
  }
  groupCand.sort((x, y) => y.s - x.s);
  for (const g of groupCand) {
    if (usedR.has(g.r) || g.group.some(i => text[i] !== null)) continue;
    usedR.add(g.r);
    const parts = splitAcross(g.group.map(i => boxTexts[i]), reader[g.r]);
    g.group.forEach((i, k) => { text[i] = parts[k]; order[i] = g.r + k / (g.group.length + 1); });
  }

  return { text, order, unmatched: reader.map((_, i) => i).filter(i => !usedR.has(i)) };
}

/** Divides a reader line's words among boxes (in reading order) by aligning them to the boxes' own words. */
export function splitAcross(boxTexts: string[], line: string): string[] {
  const pivot: string[] = [];
  const owner: number[] = [];
  boxTexts.forEach((t, k) => { for (const w of words(t)) { pivot.push(w); owner.push(k); } });
  const other = words(line);
  const out: string[][] = boxTexts.map(() => []);
  if (pivot.length === 0) { out[0].push(...other); return out.map(o => o.join(' ')); }
  for (const s of alignWords(pivot, other)) out[owner[Math.min(s.p0, pivot.length - 1)]].push(...other.slice(s.o0, s.o1));
  // A bracket on its own belongs with the words it encloses: ")" ends the box before, "(" starts the next.
  for (let k = 1; k < out.length; k++) {
    while (out[k].length > 1 && /^[)\]»]+$/.test(out[k][0])) out[k - 1].push(out[k].shift()!);
    while (out[k - 1].length > 1 && /^[(\[«]+$/.test(out[k - 1].at(-1)!)) out[k].unshift(out[k - 1].pop()!);
  }
  return out.map(o => o.join(' '));
}
