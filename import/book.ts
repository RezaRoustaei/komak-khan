// Book folders: the one format every book is imported from (described in README.md, "Book folders").
//
//   $KOMAK_DATA/books/<id>/book.json     the book's profile
//   $KOMAK_DATA/books/<id>/lines.jsonl   one line per row, pages and lines in reading order
//
// Loading checks the folder and lists every problem; a book with problems is never imported.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../shared/env.ts';

export interface Book {
  id: string;
  title_fa: string;
  title_en?: string;
  about_fa?: string;
  rights_note: string;
  takedown_contact: string;
  answers_needed: number;     // matching answers that close a question where the machines have no majority
  answers_max: number;        // most people asked before such a question is called disputed
  ask_spacing: boolean;       // ask about differences only in spaces or half-spaces? false: the majority decides
  held_out_parts: string[];   // parts (issues, volumes) kept for testing Khana: never training data
  not_for_khana?: string[];   // lines kept in the text but in no Khana export, train or test (e.g. another language)
  open_parts?: string[];      // parts open to people when first imported; later opened and closed by a maintainer
}

export interface BookLine {
  page: string;               // page ref, e.g. 'p53'
  part?: string;              // issue, volume or chapter, e.g. '6'; opened to people one part at a time
  part_label?: string;        // how the part is shown, e.g. 'شمارهٔ ۶' (default: the part itself)
  part_page?: number;         // page within the part
  page_label?: string;        // shown to people, e.g. 'شمارهٔ ۶، صفحهٔ ۱'
  line: string;               // line ref, unique in the book, e.g. 'p53-000'
  image?: string;             // a path relative to the book folder, or the JPEG itself as base64; none: no questions
  readings: Record<string, string>;   // reader name → text, any number of readers
  suggested: string;          // the best guess at the text, the base the questions correct
}

export interface LoadedBook {
  book: Book;
  lines: BookLine[];
  dir: string;
  /** Problems that stop an import. A book with any is never loaded into the bot. */
  problems: string[];
}

const PLACEHOLDER = /^\s*$|PLACEHOLDER|FILL IN|TODO|TBD|\[.*\]/i;

export function bookDir(id: string): string {
  return dataDir('books', id);
}

/** The line's image bytes: a file in the book folder, or base64 in the row. */
export function lineImage(dir: string, line: BookLine): Buffer | undefined {
  if (!line.image) return undefined;
  if (/\.(jpe?g|png)$/i.test(line.image)) return readFileSync(join(dir, line.image));
  return Buffer.from(line.image, 'base64');
}

export function loadBook(id: string): LoadedBook {
  const dir = bookDir(id);
  const problems: string[] = [];
  const bookFile = join(dir, 'book.json');
  const linesFile = join(dir, 'lines.jsonl');
  if (!existsSync(bookFile)) throw new Error(`no book.json in ${dir}`);
  if (!existsSync(linesFile)) throw new Error(`no lines.jsonl in ${dir}`);
  const book = JSON.parse(readFileSync(bookFile, 'utf8')) as Book;

  if (book.id !== id) problems.push(`book.json id is "${book.id}", but the folder is "${id}"`);
  if (!/^[a-z0-9-]+$/.test(book.id ?? '')) problems.push('id must be lowercase letters, digits and hyphens');
  for (const f of ['title_fa', 'rights_note', 'takedown_contact'] as const) {
    if (typeof book[f] !== 'string' || PLACEHOLDER.test(book[f])) problems.push(`${f} is missing or a placeholder`);
  }
  if (!Number.isInteger(book.answers_needed) || book.answers_needed < 1) problems.push('answers_needed must be a whole number, 1 or more');
  if (!Number.isInteger(book.answers_max) || book.answers_max < book.answers_needed) problems.push('answers_max must be at least answers_needed');
  if (typeof book.ask_spacing !== 'boolean') problems.push('ask_spacing must be true or false');
  if (!Array.isArray(book.held_out_parts) || book.held_out_parts.some(p => typeof p !== 'string')) {
    problems.push('held_out_parts must be a list of part names (strings), [] if none');
  }

  const lines: BookLine[] = [];
  const seen = new Set<string>();
  readFileSync(linesFile, 'utf8').split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    let l: BookLine;
    try { l = JSON.parse(raw); } catch { problems.push(`lines.jsonl row ${i + 1}: not JSON`); return; }
    const at = `lines.jsonl row ${i + 1} (${l.line})`;
    if (!l.page || !l.line) problems.push(`${at}: page and line are required`);
    if (seen.has(l.line)) problems.push(`${at}: line ref used twice`);
    seen.add(l.line);
    if (!l.readings || typeof l.readings !== 'object') problems.push(`${at}: readings must be {reader: text}`);
    if (typeof l.suggested !== 'string') problems.push(`${at}: suggested must be text`);
    // U+FFFD is a decoding failure, never a reading; it would be offered to people as a choice.
    if (l.readings && Object.values(l.readings).some(t => String(t).includes('\uFFFD'))) problems.push(`${at}: a reading contains � (write [؟] for an unreadable word)`);
    if (l.image && /\.(jpe?g|png)$/i.test(l.image) && !existsSync(join(dir, l.image))) problems.push(`${at}: image ${l.image} not found`);
    lines.push(l);
  });
  if (lines.length === 0) problems.push('lines.jsonl has no lines');

  // A held-out part that no line belongs to is almost surely a typo, and would hold nothing out.
  const parts = new Set(lines.map(l => l.part));
  for (const p of book.held_out_parts ?? []) if (!parts.has(p)) problems.push(`held-out part "${p}" has no lines`);
  if (book.not_for_khana !== undefined && (!Array.isArray(book.not_for_khana) || book.not_for_khana.some(r => typeof r !== 'string'))) {
    problems.push('not_for_khana must be a list of line refs (strings)');
  } else for (const r of book.not_for_khana ?? []) if (!seen.has(r)) problems.push(`not_for_khana line "${r}" does not exist`);
  if (book.open_parts !== undefined && (!Array.isArray(book.open_parts) || book.open_parts.some(p => typeof p !== 'string'))) {
    problems.push('open_parts must be a list of part names (strings)');
  } else for (const p of book.open_parts ?? []) if (!parts.has(p)) problems.push(`open part "${p}" has no lines`);

  return { book, lines, dir, problems: problems.slice(0, 50) };
}

/** Whether a line is held out, decided from the book folder alone (the export checks the database against this). */
export function splitOf(book: Book, line: BookLine): 'train' | 'test' {
  return line.part !== undefined && book.held_out_parts.includes(line.part) ? 'test' : 'train';
}
