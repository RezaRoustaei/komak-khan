# Going live

Everything below runs from the repository root. Secrets are typed into prompts or `.env`, never into chat or a
committed file.

The bot is one Node server on Railway (decision 63): it answers Telegram, serves the site, runs `/daily` every
quarter hour, and keeps the database (one SQLite file) and the line images on the service's volume at `/data`.

## 0. Once: tools

```sh
npm install                 # import/export scripts (sharp)
cd bot && npm install       # TypeScript, for `npm run check`; the server itself needs no packages
railway login               # opens the browser for the Railway account
```

Node 22.18 or later runs the TypeScript as it is.

## 1. Telegram

1. In @BotFather: `/newbot`, pick the name «کمک‌خوان» and a username ending in `bot`. Keep the token for step 3.
2. `/setjoingroups` → Disable (the bot only works in private chats).
3. `/setdescription` and `/setabouttext`: a line in Persian, e.g. «با چند ضربه به خواندن دوبارهٔ روزنامه‌های قدیمی
   فارسی کمک کنید.»
4. `/setuserpic` if there is a picture.
5. Put the username in `site/index.html` (`BOT_USERNAME`).

## 2. Railway: project, service, volume

```sh
railway init --name komak-khan                   # links this folder to the new project
railway add --service bot
railway volume --service bot add --mount-path /data
railway domain --service bot                     # prints https://bot-….up.railway.app
```

In the service's settings (dashboard, or `update-service` in Railway's MCP): healthcheck path `/healthz`, restart
policy "always". The build is the repository's `Dockerfile`; the service runs a single replica, because the
database is a file on its volume.

## 3. Secrets

```sh
openssl rand -hex 32 | railway variables --service bot --set-from-stdin TELEGRAM_WEBHOOK_SECRET --skip-deploys
railway variables --service bot --set-from-stdin TELEGRAM_BOT_TOKEN --skip-deploys   # paste the token, then Ctrl-D
railway variables --service bot --set-from-stdin ADMIN_SECRET --skip-deploys         # the same value as in .env
railway variables --service bot --set-from-stdin MAINTAINER_IDS --skip-deploys       # your numeric Telegram id(s)
```

A numeric Telegram id can be found by forwarding one of your messages to a bot such as @userinfobot. Generate
`ADMIN_SECRET` with `openssl rand -hex 32` and put it in `.env` too.

## 4. Deploy and connect

```sh
railway up --service bot --detach -m "what changed"
railway deployment list --service bot            # wait for SUCCESS
curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/setup
```

The last line registers the webhook (with the webhook secret) and the command menu. A deploy restarts the server:
for the few seconds it takes, Telegram holds the updates and delivers them after. Migrations in `bot/migrations/`
are applied at start-up, each once.

A custom domain: Railway dashboard → the service → Settings → Networking → Custom domain, then the DNS record it
names, then `/admin/setup` again at the new address.

## 5. Load a book

Set `KOMAK_BOT_URL=https://<domain>` and `ADMIN_SECRET` in `.env` (`KOMAK_DATA` is already there). The book folder
is `$KOMAK_DATA/books/<book>/` (format: README.md, "Book folders"); fill in `takedown_contact` in its `book.json`
first. Without it the import refuses.

The boxes need Tesseract with its Persian model (decision 79): `brew install tesseract`, then put
`fas.traineddata` (from github.com/tesseract-ocr/tessdata_best) in `$KOMAK_DATA/tessdata/`. Without it every word
question shows the whole line instead of a box.

```sh
node import/build.ts sur-esrafil --check         # ready? how many questions?
node import/build.ts sur-esrafil                 # question images + import.sql (resumes if stopped; ~25,000 images)
node import/upload.ts sur-esrafil                # images to the server (resumes if stopped; ~15 minutes)
node tools/sql.ts --file "$KOMAK_DATA/build/sur-esrafil/import.sql"
```

The project is imported as `draft`, with the parts listed in `book.json`'s `open_parts` open (for Sur-e
Esrafil: the held-out issues 6, 17, 31) and every other issue closed. To open the book:

```sh
node tools/sql.ts "UPDATE projects SET status = 'open' WHERE id = 'sur-esrafil'"
```

To rebuild the book folder from the raw readings (only if those change): `node import/prepare/sur-esrafil.ts`.

## 6. Check

- Open the domain: the landing page shows progress with the date.
- In Telegram: `/start`, choose the book, answer a few questions, `/me`, `/daily`.
- `railway logs --service bot` shows the server's log.

## Day to day

- **SQL** on the live database: `node tools/sql.ts "<sql>"`. A `SELECT` goes through a read-only connection; anything
  else runs in one transaction. After a hand edit of tasks or lines, rebuild the counts (below).
- **Export** (text and Khana data): `node export/export.ts sur-esrafil --remote` → `$KOMAK_DATA/export/sur-esrafil/`.
- **Open the next issue** (or close one): questions come from open issues only, earliest open issue first.

  ```sh
  curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" "https://<domain>/admin/parts/sur-esrafil/7-8?open=1"   # open=0 closes
  ```

  Part names are as in `lines.jsonl` (`1` … `32`, `7-8`, `y1` … `y3`).
- **Open answers** (on the site, automatic): every night, and at each start-up, the server writes each open book's
  settled questions, people's answers only (the image shown and the agreed reading), to
  `/open/<book>-answers.zip` and `.jsonl`; the landing page lists them. To write them now:
  `curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/open`.
- **Open dataset**: `node export/dataset.ts sur-esrafil --remote` → `$KOMAK_DATA/dataset/sur-esrafil/<date>/`, with
  its card, CC0 licence, `train/` and `test/` (evaluation only). Needs `dataset-card.md` in the book folder. A
  finished version is never rewritten; give `--version` to name another.
- **After any hand edit** of tasks or lines (a patch, a takedown), rebuild the kept counts:
  `curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/recount`. It reads every line, question
  and answer once.
- **New rules for a live book** (as on 2026-12-07, decisions 78-79), with the bot stopped (webhook removed):
  copy the database (`/admin/backup`), `node import/update.ts <book> --db copy.sqlite`, then `--try` (applies it to
  a copy of the copy and checks that no answer moved), `node import/rework.ts <book> --db <the tried copy>` (the
  questions people had started), `node import/upload.ts <book> --from update`, check the copy, and put it live with
  `/admin/restore?really=1`.
- **Database changes** go in `bot/migrations/` as the next numbered file; the server applies it at start-up, in one
  transaction, and records it in `d1_migrations` (the name comes from the D1 days and is kept so the history is one).
- **Backups**: every night at 00:00 UTC the server writes `/data/backups/komak-khan-<date>.sqlite` and keeps the
  last seven. Railway's volume backups (service → Volume → Backups) keep copies off the volume; turn on a daily
  schedule there. To keep one yourself: `curl -H "x-admin-secret: <ADMIN_SECRET>" -o komak-khan.sqlite
  https://<domain>/admin/backup` (outside the repository: it holds people's ids and answers).
- **Going back to a backup**: `curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" --data-binary @komak-khan.sqlite
  "https://<domain>/admin/restore?really=1"`. It also takes an SQL dump. The database as it was is kept in
  `/data/backups/before-restore-<time>.sqlite`.
- **Reads**: every query's plan is checked the first time it runs; one that reads a whole big table, counts or sorts
  one is logged as `BAD PLAN`, and one slower than 50 ms as `SLOW QUERY` (decisions 60, 61). Look for them in
  `railway logs --service bot`; the simulation fails on either. A query that must read everything (the admin
  recount) says so with `/* scan ok: … */`.
- **Messages from people** (`/contact`, the site's "پیام به ما") arrive in your Telegram chat with the bot as
  «✉️ پیام تازه #u…». Reply to that message (Telegram's Reply) and the bot sends your answer to them. When the command
  menu changes (a new command), run `/admin/setup` again (section 4).
- **Disputed questions** come to maintainers first in the bot; the export also lists them.
- **Pause** a project: `node tools/sql.ts "UPDATE projects SET status = 'paused' WHERE id = '…'"` (it disappears
  from the bot).
- **Takedown** of a book: remove its images, then its questions and answers, and keep the project row as the record:

  ```sh
  curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/takedown/<project>
  node tools/sql.ts "
    UPDATE users SET awaiting_task = NULL WHERE awaiting_task IN (SELECT id FROM tasks WHERE project_id = '<project>');
    DELETE FROM answers WHERE task_id IN (SELECT id FROM tasks WHERE project_id = '<project>');
    DELETE FROM redo WHERE task_id IN (SELECT id FROM tasks WHERE project_id = '<project>');
    DELETE FROM tasks WHERE project_id = '<project>';
    UPDATE projects SET status = 'taken_down' WHERE id = '<project>';"
  curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/recount
  ```

- **Takedown requests** arrive as GitHub issues (template "Takedown request"); answer within 7 days. While one is
  looked into, close the parts it names (above) or pause the book.
- **Tests**: `npm test` (aligner, agreement, book folders, dataset card, the database layer and its plan check) and
  `npm run simulate` (the whole server against a fake Telegram, ending with a busy day; needs the book folder in
  `$KOMAK_DATA/books/sur-esrafil/`; it builds its own small test books in a temporary folder).

## Coming back (stopped 2026-12-19)

The Railway project was deleted on 2026-12-19 (DECISIONS 80); the Telegram bot and its token still exist. To bring
it back: sections 2-4 make a new project, volume and secrets and deploy; then put the final database copy back with
`/admin/restore?really=1`, upload the question images with `node import/upload.ts sur-esrafil --from update` (its
list of uploaded images names the old address, so all are sent again), and `POST /admin/setup` sets the webhook. The
database copy and the images are in the data folder (`final-2026-12-19/`, `build/sur-esrafil/update/`).

## Costs

One small always-on service and a volume, on the Railway plan already paid for: usage is billed by the minute of
CPU and memory used and by the volume's size (Sur-e Esrafil's ~25,000 question images are about 450 MB; the
database is tens of MB). There are no per-request or per-row limits. `railway metrics --service bot --since 24h`
shows what it uses.
