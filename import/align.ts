// Finds where machine readings of one printed line disagree, word by word.
//
// Each reader's words are aligned to a pivot (the suggested text) by edit distance on words, allowing one word to
// match two (readers split and join words differently: "جهان گیر" / "جهانگیر"). The pivot is then cut wherever
// every reader has a word boundary, and each piece is either agreed or becomes a question.

import { UNREADABLE, lettersKey, stripUnsure, words } from '../shared/persian.ts';

export interface Reading { reader: string; text: string }

/** How sure the machines are about a piece of the line, which sets how many people must confirm it. */
export type Doubt =
  | 'marks'     // readers agree on the letters; only vowel marks, hamza or spacing differ
  | 'majority'  // all but one reader agree on the letters
  | 'letters'   // no majority on the letters
  | 'single'    // only one reader could read it
  | 'none';     // no reader could read it: people type it

export interface Piece {
  from: number;          // pivot word index, inclusive
  to: number;            // exclusive
  agreed?: string;       // set when no question is needed
  choices?: string[];    // distinct readings, most-supported first
  votes?: number[];      // how many readers gave each choice
  doubt?: Doubt;
  byReader?: Record<string, string>;   // what each reader read here ('' for nothing), for the rules in rules.ts
}

export interface LinePlan {
  pivot: string[];
  pieces: Piece[];
  /** Set instead of word questions when readings differ too much to split into words. */
  wholeLine?: { choices: string[]; doubt: Doubt; byReader: Record<string, string> };
}

// Above these, a line becomes one whole-line question: boxing most of a line word by word helps nobody.
const MAX_PIECE_WORDS = 4;
const MAX_DOUBTFUL_SHARE = 0.6;

interface Seg { p0: number; p1: number; o0: number; o1: number }

function editDistance(a: string, b: string): number {
  const A = [...a], B = [...b];
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= B.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[B.length];
}

/** 0 for the same letters, 1 for nothing in common. */
function distance(a: string[], b: string[]): number {
  if (a.length === 1 && b.length === 1 && (a[0] === UNREADABLE || b[0] === UNREADABLE)) return 0.3;
  const x = lettersKey(a.join(' ')), y = lettersKey(b.join(' '));
  const n = Math.max([...x].length, [...y].length);
  return n === 0 ? 0 : editDistance(x, y) / n;
}

/** Aligns `other` to `pivot`; every pivot and other word lands in exactly one segment. */
export function alignWords(pivot: string[], other: string[]): Seg[] {
  const n = pivot.length, m = other.length;
  const INF = Number.MAX_VALUE;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
  const back: [number, number][][] = Array.from({ length: n + 1 }, () => new Array(m + 1));
  cost[0][0] = 0;
  // Substituting a word costs up to 1.6, less than deleting and inserting (2), so similar words pair up.
  // Joining or splitting words pays a little extra so a plain one-to-one match wins when it fits as well.
  const steps: [number, number, number][] = [[1, 1, 0], [1, 0, 1], [0, 1, 1], [2, 1, 0.2], [1, 2, 0.2]];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (cost[i][j] === INF) continue;
      for (const [di, dj, extra] of steps) {
        const ni = i + di, nj = j + dj;
        if (ni > n || nj > m) continue;
        const c = cost[i][j] + (di && dj ? 1.6 * distance(pivot.slice(i, ni), other.slice(j, nj)) + extra : extra);
        if (c < cost[ni][nj]) { cost[ni][nj] = c; back[ni][nj] = [i, j]; }
      }
    }
  }
  const segs: Seg[] = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const [pi, pj] = back[i][j];
    segs.unshift({ p0: pi, p1: i, o0: pj, o1: j });
    i = pi; j = pj;
  }
  // A word with no pivot partner joins the next segment (or the last one), so it is never lost from the choices.
  const out: Seg[] = [];
  let pending: Seg | null = null;
  for (const s of segs) {
    if (s.p0 === s.p1) { pending = pending ? { ...pending, o1: s.o1 } : s; continue; }
    if (pending) { out.push({ ...s, o0: pending.o0 }); pending = null; } else out.push(s);
  }
  if (pending) {
    if (out.length) out[out.length - 1].o1 = pending.o1;
    else out.push({ p0: 0, p1: n, o0: pending.o0, o1: pending.o1 });
  }
  return out;
}

function clean(ws: string[]): string {
  return ws.map(stripUnsure).join(' ');
}

/** Distinct readings ordered by how many readers gave them, then by reader order. */
function rank(texts: string[]): { text: string; votes: number }[] {
  const byKey = new Map<string, { text: string; votes: number; first: number }>();
  texts.forEach((t, i) => {
    const e = byKey.get(t);
    if (e) e.votes++; else byKey.set(t, { text: t, votes: 1, first: i });
  });
  return [...byKey.values()].sort((a, b) => b.votes - a.votes || a.first - b.first);
}

function judge(texts: string[]): { agreed?: string; choices?: string[]; votes?: number[]; doubt?: Doubt } {
  const readable = texts.filter(t => t !== '' && !t.split(' ').includes(UNREADABLE));
  if (readable.length === 0) return { choices: [], doubt: 'none' };
  const ranked = rank(readable);
  // Agreement needs two readers at least: one reader alone is not a check.
  if (ranked.length === 1) {
    return readable.length >= 2 ? { agreed: ranked[0].text } : { choices: [ranked[0].text], doubt: 'single' };
  }
  const choices = ranked.map(r => r.text);
  const votes = ranked.map(r => r.votes);
  const letters = rank(readable.map(lettersKey));
  if (letters.length === 1) return { choices, votes, doubt: 'marks' };
  if (letters[0].votes >= 2 && letters[0].votes === readable.length - 1) return { choices, doubt: 'majority' };
  return { choices, doubt: 'letters' };
}

const DOUBT_ORDER: Doubt[] = ['marks', 'majority', 'single', 'letters', 'none'];
function worse(a: Doubt, b: Doubt): Doubt {
  return DOUBT_ORDER.indexOf(a) >= DOUBT_ORDER.indexOf(b) ? a : b;
}

/** Plans the questions for one line. `pivotText` is the suggested reading; readers with '' are ignored. */
export function planLine(pivotText: string, readings: Reading[]): LinePlan {
  const pivot = words(pivotText);
  const readers = readings.filter(r => r.text.trim() !== '').map(r => ({ ...r, words: words(r.text) }));
  if (pivot.length === 0 || readers.length === 0) return { pivot, pieces: [] };

  const segsByReader = readers.map(r => alignWords(pivot, r.words));
  // Cut the pivot only where every reader has a boundary.
  const cuts = new Set<number>(Array.from({ length: pivot.length + 1 }, (_, i) => i));
  for (const segs of segsByReader) {
    const mine = new Set<number>([pivot.length, ...segs.map(s => s.p0)]);
    for (const c of [...cuts]) if (!mine.has(c)) cuts.delete(c);
  }
  const bounds = [...cuts].sort((a, b) => a - b);

  const raw: Piece[] = [];
  for (let b = 0; b + 1 < bounds.length; b++) {
    const from = bounds[b], to = bounds[b + 1];
    const texts = readers.map((r, ri) => {
      const ws: string[] = [];
      for (const s of segsByReader[ri]) if (s.p0 >= from && s.p1 <= to) ws.push(...r.words.slice(s.o0, s.o1));
      return clean(ws);
    });
    raw.push({ from, to, ...judge(texts), byReader: byReader(readers, texts) });
  }

  // Neighbouring doubtful pieces become one question: two boxes side by side are harder than one.
  const pieces: Piece[] = [];
  for (const p of raw) {
    const last = pieces[pieces.length - 1];
    if (p.agreed === undefined && last && last.agreed === undefined) {
      pieces[pieces.length - 1] = mergePieces(last, p, readers, segsByReader);
    } else pieces.push(p);
  }

  const doubtful = pieces.filter(p => p.agreed === undefined);
  const doubtfulWords = doubtful.reduce((n, p) => n + p.to - p.from, 0);
  if (doubtful.some(p => p.to - p.from > MAX_PIECE_WORDS) ||
      (doubtful.length > 0 && doubtfulWords / pivot.length > MAX_DOUBTFUL_SHARE && pivot.length > 2)) {
    const texts = readers.map(r => clean(r.words));
    const whole = judge(texts);
    const doubt = doubtful.reduce<Doubt>((d, p) => worse(d, p.doubt!), 'marks');
    return { pivot, pieces, wholeLine: { choices: whole.choices ?? [whole.agreed!], doubt, byReader: byReader(readers, texts) } };
  }
  return { pivot, pieces };
}

function mergePieces(a: Piece, b: Piece, readers: { reader: string; words: string[] }[], segsByReader: Seg[][]): Piece {
  const from = a.from, to = b.to;
  const texts = readers.map((r, ri) => {
    const ws: string[] = [];
    for (const s of segsByReader[ri]) if (s.p0 >= from && s.p1 <= to) ws.push(...r.words.slice(s.o0, s.o1));
    return clean(ws);
  });
  const j = judge(texts);
  // A merged piece is at least as doubtful as its worst part.
  return { from, to, ...j, doubt: j.doubt ? worse(j.doubt, worse(a.doubt!, b.doubt!)) : undefined, byReader: byReader(readers, texts) };
}

function byReader(readers: { reader: string }[], texts: string[]): Record<string, string> {
  return Object.fromEntries(readers.map((r, i) => [r.reader, texts[i]]));
}
