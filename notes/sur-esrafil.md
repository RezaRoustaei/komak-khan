# Sur-e Esrafil (صور اسرافیل), 1907-09: data notes

Book id `sur-esrafil`. Book folder: `$KOMAK_DATA/books/sur-esrafil/` (format in README.md), prepared from the raw
readings in `$KOMAK_DATA/import/sur-esrafil/readings/` by `import/prepare/sur-esrafil.ts`. None of it is
committed here.

## What is in the book

The owner's scan of a reprint of the whole paper: 298 scan pages. The book holds scan pages 11-292: issues 1-32
of the Tehran paper (7 and 8 are one double issue; issue 2 has 10 pages, 7-8 has 16, the rest 8) and the three
issues printed in Yverdon in 1909 (parts `y1`-`y3`). Issues are found from the printed running heads, each run
starting at a page printed "page 1"; a misprinted head (scan page 108 says issue 11) stays with its neighbours.

Left out: scan pages 1-10 (the reprint's front matter and modern preface) and 293-298 (a photo plate, blank sheets,
and a modern note on Dehkhoda dated 1334/1955). They are not the 1907-09 paper and the rights note does not
cover them.

## Held out: issues 6, 17 and 31

These three issues (scan pages 53-60, 141-148 and 253-260; 1,667 lines) are Khana's Sur-e Esrafil test set.

- Their corrected text must **never** go into Khana's training data, nor anything derived from it: agreed lines,
  typed answers, or line images paired with agreed text.
- `book.json` lists them in `held_out_parts`; every page of them is imported as `split = 'test'`. The prepare
  script stops unless these issues come out on exactly those scan pages.
- The export writes them only as test data, in a separate file from any training data, and stops if the database's
  marks disagree with the book folder's.
- Known-answer tasks drawn from these issues score volunteers inside Komak-khan only; that does not change their status.
- Any other issue Khana holds out is added to `held_out_parts`, before import.

## Rights and takedown

- Rights note (from the owner, shown on the site): «صور اسرافیل در سال‌های ۱۲۸۶ تا ۱۲۸۸ خورشیدی (۱۹۰۷–۱۹۰۹) منتشر
  شد و از دیرباز در مالکیت عمومی است. اینجا فقط سطرهای جداشده از اسکن نشان داده می‌شوند، برای بازخوانی همگانی.»
- Published only line by line, as question images; never as whole pages or as a whole.
- Takedown contact: the pinned issue https://github.com/RezaRoustaei/komak-khan/issues/1 (text in
  `notes/takedown-issue.md`), in `book.json`. A takedown removes
  the images (on the server) and questions; the project row stays, marked `taken_down`.

## Opening

Issues are opened one at a time (`open_parts` in `book.json`, then `/admin/parts/…`). The held-out issues 6, 17
and 31 open first.

## Open dataset

`node export/dataset.ts sur-esrafil` writes a CC0 version; issues 6, 17, 31 go only to `test/`, labelled
evaluation only. The card is `dataset-card.md` in the book folder.

## Readers

| reader | scan pages |
| --- | --- |
| `khana-k5` (Khana k5: line boxes, line images, text) | all |
| `claude` | 11-292 |
| `gemini` (Gemini 3.1 Pro) | 11-292, except 224 (stuck repeating a line; left out). 131 is partial: first 22 of 76 lines |
| `gemini-flash` (Gemini 3.5 Flash) | a sample of 18 pages |
| `fable` (Claude Fable 5.2, read blind page by page, 2026-11-30 to 12-01) | 11-292 |

So every page has four readings except 224 (Claude, Fable and Khana).

The LLM readers give page text in reading order; Khana gives line boxes, ordered row by row across columns. The
prepare script matches each reader's lines to Khana's boxes by content (letter-pair similarity), including a
running head cut into several boxes and a verse whose two halves share one box. On the held-out pages it agrees
with the owner's earlier matching (`rows.json`) on 1,530 of its 1,539 Claude lines and 1,545 of its 1,550 Gemini
lines; the rest it leaves unmatched rather than guess (two Claude lines differ by a space). Reading order comes from the readers (Claude, else Gemini). Readers' Arabic ي ك ى and Arabic-Indic
digits are stored in the Persian forms. In the texts `[؟]` marks a word a reader could not read and `word؟` one it
was unsure of.

### Fable, the fifth reader (added 2026-12-02)

Added after the import by `node import/prepare/add-reader.ts sur-esrafil fable <dir>`, which lines a reader's page
text up with the rows already in `lines.jsonl` in reading order (one reader line per row at most; a running head
cut into boxes is shared out among them) and saves each page's result in `$KOMAK_DATA/import/sur-esrafil/add-fable/`.
Re-running `import/prepare/sur-esrafil.ts` rewrites `lines.jsonl` without Fable: run add-reader with `--write`
again afterwards. Of 20,204 rows, 19,684 have a Fable reading; of the 520 without, 496 are Khana-only boxes
(ornaments, masthead engraving, stray marks). Of Fable's 19,258 lines, 74 went to no row, almost all the masthead
lettering («صور اسرافیل», «حریت مساوات اخوت») that no box holds.

- Fable's text is stored **verbatim**, unlike the other readers: its «word؟» flags, the Arabic ك it writes as the
  type shows it (mostly «یك», 1,108 times) and printer's errors written as printed and flagged («وقتی؟» where the
  sense wants «وقعی»). Whether ک/گ is normalised and how printer's errors are shown are the owner's decisions,
  applied as a separate step.
- p224's verse is four columns; Fable read each couplet as a line, so most of its rows take two Fable lines.
  Claude's text of p224 is off by a couplet on many rows, so there Fable and Khana agree and Claude does not.

### Printed oddities, all read correctly

- p178's running head prints «شمارهٔ ۲۹» for issue 21 (checked in the scan); p52's prints «شماره ۴» for issue 5.
- p216 prints the year «۱۳۱۶» among ۱۳۲۶ dates; p267 a three-digit year «۱۳۰»; p288 gives Mirza Jahangir Khan's
  death year as «۱۳۲۴» (he died in 1326).
- p292's page number «۸۰؟» is unsure; p213's top line «سال اول» and p85's top line are cut off in the scan itself.
- From p269 the paper is the new series printed in Yverdon («شماره ۱»): the edition must mark the break.
- Errata tables («غلط‌نامه») on p181 and p189 give the paper's own corrections: a source for the edition.

### p194: Azerbaijani Turkish

p194 is mostly Azerbaijani Turkish verse. Owner (2026-12-01): its full text stays in the archive edition, but its
Turkish lines stay **out of anything exported for Khana's training** (Khana flags Turkish, it does not read it);
its Persian lines may train. Enforced through `not_for_khana` in book.json: the 59 verse lines p194-016 to p194-064
(in reading order), less the two Persian half-lines «گر رفت پدر پسر بماناد» / «جای خر کرهٔ خر بماناد» (p194-049, -051).
