# Komak-khan (کمک‌خوان)

A Telegram bot where volunteers proofread old Persian print, one small question at a time. Machines (Khana, Gemini,
Claude) read a scanned line; where they disagree, the bot shows people the line with the doubtful word boxed and the
readings as buttons. When two or three people agree, that piece is proofread. Telegram only: no website login, no
sign-up, no app store. One domain holds a short landing page and each project's progress.

Started 2026-11-28 by the owner of Khana. First project: the newspaper Sur-e Esrafil (1907-09). Launches with Khana's
release: "Khana still needs to improve; let's bring Sur-e Esrafil back together." The owner maintains the projects at
first; other maintainers may run their own OCR projects later.

## How it works

- **Projects → pages → lines → tasks.** A task is one doubtful word (or a whole line where readings differ too much)
  in one line image, with 2-4 choices and "none of these", which asks the person to type it.
- **Users choose** a project or "random". `/daily` lets them ask for N tasks a day at a time they pick; anyone who
  blocks the bot is dropped.
- **Agreement closes a task**: 2-3 matching answers (the number per project). Lines where all machine readings agree
  on the letters need one confirmation or none.
- **Known-answer tasks** are mixed in unseen; they give each person a reliability score that weights their answers.
  Nobody sees the score.
- **Progress is public per project** ("4,210 of 18,000 lines checked"); a person's own count and an optional name in
  the credits.

## Rules that are not negotiable

- **Store the minimum**: the Telegram user id, which tasks they answered, their answers, their reliability score,
  their `/daily` setting, and a credits name only if they give one. No phone numbers, usernames or profile data kept.
- **Tell people where their work goes**: in `/start`, say that answers become open training and test data for Khana
  and an open text of the book.
- **Held-out material stays held out**: lines from Khana's evaluation sets (Sur-e Esrafil issues 6, 17, 31 and any
  other held-out book) are marked as test data in the export and never enter Khana's training data.
- **Every book has a rights note and a takedown contact.** Rights are the maintainer's call per book; a takedown
  request removes the book's images and tasks.
- **No secrets in the repository or in chat.** The bot token and any keys live in `.env` (git-ignored) and in the
  host's secret store.
- **Everything here becomes public, history included.** Never commit scans, volunteers' ids or answers, or anything
  about the owner's other work. Data lives outside the repository.
- **Measured claims only.** Numbers on the landing page come from the database, with the date.
- **Every long job has save points**: imports and exports write item by item; a restart skips what is done.

## Build

- Bot on Railway: one Node server (webhook), the database in one SQLite file and the line images as files, both on
  the service's volume; Telegram caches each photo after the first send by its `file_id`. No query may read a whole
  big table, count or sort one on a request (the plan check in `bot/src/sqlite.ts`; DECISIONS 60, 61, 63).
- `bot/`: `server.ts` (HTTP, the site, the `/daily` timer, nightly backups) and `src/`: webhook handler (questions,
  answers, `/start`, `/next`, `/daily`, `/projects`, `/me`, `/name`), admin routes, `/api/progress`;
  `bot/migrations/` is the schema
- `import/`: turns a book folder (`$KOMAK_DATA/books/<id>/`, format in README.md) into questions (`build.ts`,
  `upload.ts`); `import/prepare/` converts raw data into book folders
- `export/`: agreed lines out, as text and as training/test data for Khana
- `site/`: the landing page and progress, served by the same server
- `shared/`: Persian text rules used by all three
- `tools/sql.ts`: SQL against the live database
- `DEPLOY.md`: going live and day-to-day operations; `DECISIONS.md`: choices made on the owner's behalf
- Tests: `npm test` (unit), `npm run simulate` (whole bot against a fake Telegram)
- `notes/<project>.md`: each project's data notes (held-out parts, rights, takedown contact, readers); read before
  importing or exporting that project

Data lives outside the repository, reached through `KOMAK_DATA`; nothing in the code names a machine path.

## Style

Bot text in Persian first, short and warm; English only where asked. Comments explain *why*. Commit messages say
what changed, in prose. Talk to the owner in plain words, in Berlin time.
