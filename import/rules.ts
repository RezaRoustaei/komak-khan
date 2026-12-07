// What the machines settle without asking people (owner, 2026-12-07). The owner looked at the questions people
// were given and found most disagreements were not about the print at all: spacing, a full stop three spaces off,
// ک against گ, or a box drawn on the wrong word. So, for each doubtful piece of a line:
//
//   1. the readings differ only in typography (spaces, punctuation, letter forms): Fable's is taken;
//   2. they differ only in ک/گ as well: Fable's is taken, since Fable reads by sense, and the line is marked;
//   3. Fable and at least two other readers agree, typography and ک/گ aside: Fable's is taken. In held-out parts
//      (Khana's test set, which must be checked by people) it is asked instead, and one person who answers the
//      same as Fable settles it (Fable's reading counts as one vote; tasks.machine_answer);
//   4. only Khana read anything there (an ornament, a speck, a page heading the others skipped): left out, since
//      Khana's own guess cannot check Khana;
//   5. anything else is asked, with choices that differ only in typography or ک/گ merged into one.
//
// Vowel marks, hamza and madda are the print's writing and are never folded: «سؤ» and «سوء» stay two readings.
// The check behind rule 3: 20 random such questions all right, and of 1,135 answers to them, 2 at most where Fable
// may have misread the print (DECISIONS 78).

import { UNREADABLE, typoKey, gafKey } from '../shared/persian.ts';
import type { Doubt } from './align.ts';

export const TRUSTED = 'fable';
const BACKERS_NEEDED = 2;

export type RuleName = 'typography' | 'gaf' | 'fable' | 'single';
export type Ruling =
  | { agreed: string; by: RuleName }
  | { choices: string[]; doubt: Doubt; machine?: string };

const readable = (t: string | undefined): t is string => !!t && t.trim() !== '' && !t.split(/\s+/).includes(UNREADABLE);

export function rule(choices: string[], doubt: Doubt, byReader: Record<string, string>, heldOut: boolean): Ruling {
  const read = Object.entries(byReader).filter(([, t]) => readable(t)) as [string, string][];
  const fable = readable(byReader[TRUSTED]) ? byReader[TRUSTED] : undefined;
  if (read.length === 1 && read[0][0].startsWith('khana')) return { agreed: '', by: 'single' };
  // A rule needs two readers at least: one reader alone is no check.
  if (read.length >= 2 && choices.length > 0) {
    const pick = fable ?? choices[0];   // choices come most-supported first
    if (new Set(read.map(([, t]) => typoKey(t))).size === 1) return { agreed: pick, by: 'typography' };
    if (new Set(read.map(([, t]) => gafKey(t))).size === 1) return { agreed: pick, by: 'gaf' };
  }
  const merged = merge(choices, fable);
  if (fable) {
    const backers = read.filter(([r, t]) => r !== TRUSTED && gafKey(t) === gafKey(fable)).length;
    if (backers >= BACKERS_NEEDED) {
      if (!heldOut) return { agreed: fable, by: 'fable' };
      return { choices: merged, doubt, machine: merged.find(c => gafKey(c) === gafKey(fable)) ?? fable };
    }
  }
  return { choices: merged, doubt };
}

/** One button per reading: choices differing only in typography or ک/گ become one, Fable's form where it is one. */
export function merge(choices: string[], fable?: string): string[] {
  const groups = new Map<string, string>();
  for (const c of choices) {
    const k = gafKey(c);
    if (!groups.has(k)) groups.set(k, c);
    if (fable !== undefined && c === fable) groups.set(k, c);
  }
  if (fable !== undefined && !choices.includes(fable)) {
    const k = gafKey(fable);
    if (groups.has(k)) groups.set(k, fable);
  }
  return [...groups.values()];
}
