// Text rules shared by the importer, the bot and the export. Comparison keys are for deciding whether two readings
// say the same thing; they are never shown or stored as the text itself.

/** Marks a reader puts in its own text: "[؟]" a word it could not read, "word؟" a word it was unsure of. */
export const UNREADABLE = '[؟]';
/** The answer "this is not text" (an ornament, a rule, a stain): when settled, the piece is left out of the line. */
export const NOT_TEXT = '[متن نیست]';

const TATWEEL = /ـ/g;
// Vowel marks and other Arabic combining marks (fatha … sukun, hamza above/below, superscript alef, small high
// marks). Removing them means "شمارهٔ" and "شماره" compare equal; the difference becomes a marks-only choice.
const MARKS = /[ً-ٰٟۖ-ۭ]/g;
const ZWNJ = /‌/g;

const LETTER_MAP: Record<string, string> = {
  'ي': 'ی', 'ى': 'ی', 'ئ': 'ی', 'ك': 'ک', 'ۀ': 'ه', 'ة': 'ه', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ؤ': 'و',
};
const DIGITS: Record<string, string> = {};
for (let i = 0; i < 10; i++) {
  DIGITS[String.fromCharCode(0x06F0 + i)] = String(i); // Persian
  DIGITS[String.fromCharCode(0x0660 + i)] = String(i); // Arabic-Indic
}

/** Drops a reader's trailing "unsure" mark from a word: "کلمه؟" → "کلمه". A lone "؟" (a real question mark) stays. */
export function stripUnsure(word: string): string {
  return word.length > 1 && word.endsWith('؟') && word !== UNREADABLE ? word.slice(0, -1) : word;
}

/** The comparison key of a word: no tatweel, marks or half-spaces; one letter form per letter; Latin digits. */
export function key(word: string): string {
  let s = stripUnsure(word).normalize('NFC').replace(TATWEEL, '').replace(MARKS, '').replace(ZWNJ, '');
  s = s.normalize('NFC');
  let out = '';
  for (const ch of s) out += LETTER_MAP[ch] ?? DIGITS[ch] ?? ch;
  return out;
}

/** A comparison key for a run of words that also ignores spacing ("جهان گیر" = "جهانگیر"). */
export function lettersKey(text: string): string {
  return key(text).replace(/\s+/g, '');
}

/** A line as a reader read it, without its "unsure" marks: every word's trailing ؟ dropped, spaces collapsed. */
export function withoutUnsure(text: string): string {
  return words(text).map(stripUnsure).join(' ');
}

/** The letters key of a whole line, with every word's "unsure" mark dropped (lettersKey alone drops only the last). */
export function readingKey(text: string): string {
  return lettersKey(withoutUnsure(text));
}

// Differences that count as marks, not letters, when deciding how far readers agree on a line: گ against ک (the
// stroke of گ often does not print, and readers write what they think the type was) and dashes and brackets.
const MARK_LIKE = /[-‐-―_()[\]{}«»﴾﴿]/g;

/** readingKey that also ignores ک/گ and dashes and brackets: two readings with the same marksKey differ in marks only. */
export function marksKey(text: string): string {
  return readingKey(text).replace(/گ/g, 'ک').replace(MARK_LIKE, '');
}

/** Splits a line into words. Punctuation stays attached as printed; spaces inside brackets are not words. */
export function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(w => w.length > 0);
}

/**
 * Tidies text a person typed, without changing what they wrote: trims, collapses spaces, joins Arabic letter
 * forms to Persian ones (keyboards differ, the print does not) and drops stray tatweel.
 */
export function cleanTyped(text: string): string {
  let s = text.normalize('NFC').replace(TATWEEL, '').replace(/[ \t ]+/g, ' ').trim();
  s = s.replace(/ي/g, 'ی').replace(/ى/g, 'ی').replace(/ك/g, 'ک');
  return s;
}

/** Characters that take up width in print, for estimating where a word sits in a line image. */
export function inkLength(text: string): number {
  return [...text.replace(MARKS, '').replace(ZWNJ, '')].length;
}

/**
 * Whether a question asked people to choose between ک and گ: two of its choices are the same but for ک/گ (spacing
 * aside). People answer such questions by sense (the word that is meant), while the stroke of گ often did not
 * print; so the text of these lines may not follow the ink, and the exports mark them (owner, 2026-12-02).
 */
export function asksGaf(choices: string[]): boolean {
  const spacing = (c: string) => c.replace(/[\s\u200c]/g, '');
  const folded = new Map<string, string>();
  for (const c of choices) {
    const k = spacing(c).replace(/گ/g, 'ک');
    const seen = folded.get(k);
    if (seen !== undefined && seen !== spacing(c)) return true;
    folded.set(k, spacing(c));
  }
  return false;
}

// Typography, not writing: what the 1907 type did with space and punctuation, which the restored text may tidy
// (owner, 2026-12-07: "we can change their typography … but never what they wrote"). Vowel marks, hamza and madda
// are writing and are kept in these keys.
const TYPOGRAPHY = /[\s‌ـ.،,:;؛!?؟«»()[\]{}\-‐-―*"'…٫٬/]/g;

/** Two readings with the same typoKey differ only in spacing, punctuation or Arabic letter forms (ي/ی, ك/ک). */
export function typoKey(text: string): string {
  let out = '';
  for (const ch of withoutUnsure(text).normalize('NFC').replace(TYPOGRAPHY, '')) {
    out += ch === 'ي' || ch === 'ى' ? 'ی' : ch === 'ك' ? 'ک' : DIGITS[ch] ?? ch;
  }
  return out;
}

/** typoKey that also folds گ into ک: the stroke of گ often did not print, and which one is meant is sense. */
export function gafKey(text: string): string {
  return typoKey(text).replace(/گ/g, 'ک');
}
