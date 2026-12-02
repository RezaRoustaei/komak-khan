# کمک‌خوان · Komak-khan

A Telegram bot where volunteers proofread old Persian print, one small question at a time. Three machine readers
read each scanned line; where they disagree, the bot shows the line with the doubtful word boxed and the readings
as buttons, and agreement between people settles it. The agreed text is published openly, and becomes training and
test data for the Persian OCR model Khana.

First project: the newspaper Sur-e Esrafil (1907-09).

- `bot/`: the server, on Railway (Telegram webhook, SQLite database and images on its volume, landing page)
- `import/`: turns line images and machine readings into questions
- `export/`: agreed text and labelled line images out
- `DEPLOY.md`: how to run it

Data (scans, readings, answers) lives outside this repository.

## Book folders

Every book is imported from one folder format, with no code per book:

```
$KOMAK_DATA/books/<id>/
  book.json      the book's profile
  lines.jsonl    one row per printed line, pages and lines in reading order
  images/        line images, if lines.jsonl names files rather than holding base64
```

**book.json**

```json
{
  "id": "sur-esrafil",
  "title_fa": "صور اسرافیل",
  "title_en": "Sur-e Esrafil",
  "about_fa": "one line about the book, in Persian",
  "rights_note": "why these images may be shown (shown on the site)",
  "takedown_contact": "where to ask for removal: a link or a Telegram handle",
  "answers_needed": 2,
  "answers_max": 3,
  "ask_spacing": false,
  "held_out_parts": ["6", "17", "31"],
  "open_parts": ["6", "17", "31"]
}
```

- `id`: the folder's name; lowercase letters, digits and hyphens.
- `answers_needed`, `answers_max`: for questions where the machines have no majority, how many matching answers
  close it and how many people are asked at most before it is called disputed. (Other questions need fewer: see
  `answersFor` in `import/build.ts`.)
- `ask_spacing`: whether readings that differ only in spaces or half-spaces become questions; `false` takes the
  reading most machines gave.
- `held_out_parts`: the `part` values kept as Khana's test set. Their lines are only ever exported as test data.
- `not_for_khana` (optional): line refs kept in the text but left out of every Khana export, training and test
  (for example lines in a language Khana does not read).
- `open_parts` (optional): the parts open to people when the book is first imported; the others wait until a
  maintainer opens them (DEPLOY.md). A big book is worked through a part at a time.

**lines.jsonl**, one JSON object per line:

```json
{"page": "p53", "part": "6", "part_page": 1, "page_label": "شمارهٔ ۶، صفحهٔ ۱", "line": "p53-000",
 "image": "images/p53-000.jpg", "readings": {"claude": "سال اول", "gemini": "سال اول", "khana-k5": "سال اول"},
 "suggested": "سال اول"}
```

- `page`: the page's ref; `part`, `part_label`, `part_page`, `page_label`: the issue or volume, how it is shown
  (e.g. «شمارهٔ ۶»), the page within it, and how the page is shown.
- `line`: the line's ref, unique in the book.
- `image`: a path inside the book folder, or the JPEG itself as base64. A line without an image gets no questions;
  its text is kept for the export.
- `readings`: reader name → text, for any number of readers; a reader that did not read the line is left out.
  Texts may mark `[؟]` for a word the reader could not read and `word؟` for one it was unsure of.
- `suggested`: the best guess at the line, the base the questions correct.

`node import/build.ts <id> --check` says whether a folder is ready and how many questions it would make. The import
refuses a folder with problems: no rights note or takedown contact (or a placeholder), a held-out part that no
line belongs to, a line ref used twice, a missing image.

Raw data that is not yet in this format is converted by a script in `import/prepare/` (Sur-e Esrafil's matches
the LLM readers' page texts to Khana's line boxes: `import/prepare/sur-esrafil.ts`).

`dataset-card.md` in the book folder is the card of the book's open dataset (`node export/dataset.ts <id>`): it
must have the sections *What it is*, *Source*, *How it was made*, *Limits* and *Licence*, or no dataset is written.

## Open dataset

Everything people settle is published as open data for Persian text recognition, under CC0. A dataset version
holds settled line images with their text, how each line was settled (the machines agreed, or how many people),
the machine readings, and each page's text; `test/` holds the held-out parts and is for evaluation only. It never
holds page images, Telegram ids, or anyone's answers. See `export/dataset.ts`.
