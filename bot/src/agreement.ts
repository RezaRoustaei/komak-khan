// When is a question settled? Pure functions, so the rule can be tested and changed in one place.

import { NOT_TEXT } from '../../shared/persian.ts';
/**
 * How much a person's answer counts, from their known-answer record: 1 until they have missed some, falling
 * toward 0 as they miss more. (right + 2) / (seen + 2): a new person counts fully; 5 right of 10 counts 0.58.
 */
export function weight(knownSeen: number, knownRight: number): number {
  return Math.min(1, (knownRight + 2) / (knownSeen + 2));
}

export interface Vote { answer: string; weight: number }

export type Outcome = { status: 'open' } | { status: 'done'; result: string } | { status: 'disputed' };

/**
 * A question closes when one reading's weighted support reaches `needed` and is ahead of every other reading.
 * Once `max` people have answered without that, it closes anyway if everyone agreed (they may just have low
 * weights), and is otherwise disputed for a maintainer. Skips ('') do not count.
 */
export function decide(votes: Vote[], needed: number, max: number): Outcome {
  const real = votes.filter(v => v.answer !== '');
  if (real.length === 0) return { status: 'open' };
  const score = new Map<string, number>();
  for (const v of real) score.set(v.answer, (score.get(v.answer) ?? 0) + v.weight);
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
  const [best, s1] = ranked[0];
  const s2 = ranked[1]?.[1] ?? 0;
  if (s1 >= needed - 1e-9 && s1 > s2 + 1e-9) return { status: 'done', result: best };
  if (real.length >= max) return ranked.length === 1 ? { status: 'done', result: best } : { status: 'disputed' };
  return { status: 'open' };
}

export type Part = { t: string } | { task: string };

/** The line's final text once every question on it is settled; null while any is not. */
export function assemble(parts: Part[], results: Map<string, string | null>): string | null {
  const out: string[] = [];
  for (const p of parts) {
    if ('t' in p) { out.push(p.t); continue; }
    const r = results.get(p.task);
    if (r === undefined || r === null) return null;
    if (r !== NOT_TEXT) out.push(r);
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
