# Going live

Everything below runs from the repository root unless it says `cd bot`. Secrets are typed into `wrangler secret
put` prompts or `.env`, never into chat or a committed file.

## 0. Once: tools

```sh
npm install                 # import/export scripts (sharp)
cd bot && npm install       # wrangler, TypeScript
npx wrangler login          # opens the browser for the Cloudflare account
```

## 1. Telegram

1. In @BotFather: `/newbot`, pick the name «کمک‌خوان» and a username ending in `bot`. Keep the token for step 3.
2. `/setjoingroups` → Disable (the bot only works in private chats).
3. `/setdescription` and `/setabouttext`: a line in Persian, e.g. «با چند ضربه به خواندن دوبارهٔ روزنامه‌های قدیمی
   فارسی کمک کنید.»
4. `/setuserpic` if there is a picture.
5. Put the username in `site/index.html` (`BOT_USERNAME`, now `PLACEHOLDER_bot`).

## 2. Cloudflare: database and image bucket

```sh
cd bot
npx wrangler d1 create komak-khan               # copy the printed database_id into wrangler.toml
npx wrangler r2 bucket create komak-khan-images   # first enable R2 in the dashboard (R2 Object Storage)
npm run db:remote                                # creates the tables
```

## 3. Secrets

```sh
cd bot
npx wrangler secret put TELEGRAM_BOT_TOKEN       # from BotFather
openssl rand -hex 32                             # run twice: one value for each of the next two
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_SECRET             # also put this one in the repository's .env as ADMIN_SECRET
npx wrangler secret put MAINTAINER_IDS           # your numeric Telegram id (and trusted friends'), comma-separated
npx wrangler secret put CF_ACCOUNT_ID            # the account id: `npx wrangler whoami`
npx wrangler secret put CF_API_TOKEN             # for the usage watcher, see below
```

The usage watcher (decision 62) needs a token that can only read analytics: Cloudflare dashboard → My Profile → API
Tokens → Create Token → Custom token, with one permission, **Account · Account Analytics · Read**, for this account.
Nothing else. Check it after deploying with `curl -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/usage`.

A numeric Telegram id can be found by forwarding one of your messages to a bot such as @userinfobot.

## 4. Deploy and connect

```sh
cd bot && npx wrangler deploy                    # prints https://komak-khan.<account>.workers.dev
```

Domain: in the Cloudflare dashboard, add the domain (Cloudflare becomes its DNS), then Workers & Pages →
komak-khan → Settings → Domains & Routes → Add → Custom domain. Then point Telegram at it:

```sh
curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/setup
```

That registers the webhook (with the webhook secret) and the command menu.

## 5. Load Sur-e Esrafil

Set `KOMAK_BOT_URL=https://<domain>` and `ADMIN_SECRET` in `.env` (`KOMAK_DATA` is already there). The book folder
is `$KOMAK_DATA/books/sur-esrafil/` (format: README.md, "Book folders"); fill in `takedown_contact` in its
`book.json` first. Without it the import refuses.

```sh
node import/build.ts sur-esrafil --check         # ready? how many questions?
node import/build.ts sur-esrafil                 # question images + import.sql (resumes if stopped; ~25,000 images)
node import/upload.ts sur-esrafil                # images to R2 (resumes if stopped)
cd bot && npx wrangler d1 execute komak-khan --remote --file "$KOMAK_DATA/build/sur-esrafil/import.sql"
```

The project is imported as `draft`, with the parts listed in `book.json`'s `open_parts` open (for Sur-e
Esrafil: the held-out issues 6, 17, 31) and every other issue closed. To open the book:

```sh
cd bot && npx wrangler d1 execute komak-khan --remote --command "UPDATE projects SET status = 'open' WHERE id = 'sur-esrafil'"
```

To rebuild the book folder from the raw readings (only if those change): `node import/prepare/sur-esrafil.ts`.

## 6. Check

- Open the domain: the landing page shows progress with the date.
- In Telegram: `/start`, choose the book, answer a few questions, `/me`, `/daily`.
- `npx wrangler tail` (in `bot/`) shows the bot's logs live.

## Day to day

- **Export** (text and Khana data): `node export/export.ts sur-esrafil --remote` → `$KOMAK_DATA/export/sur-esrafil/`.
- **Open the next issue** (or close one): questions come from open issues only, earliest open issue first.

  ```sh
  curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" "https://<domain>/admin/parts/sur-esrafil/7-8?open=1"   # open=0 closes
  ```

  Part names are as in `lines.jsonl` (`1` … `32`, `7-8`, `y1` … `y3`).
- **Open dataset**: `node export/dataset.ts sur-esrafil --remote` → `$KOMAK_DATA/dataset/sur-esrafil/<date>/`, with
  its card, CC0 licence, `train/` and `test/` (evaluation only). Needs `dataset-card.md` in the book folder. A
  finished version is never rewritten; give `--version` to name another.
- **After any hand edit** of tasks or lines (a patch, a takedown), rebuild the progress counts:
  `curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/recount`. It reads every line and question
  once (~100,000 rows of the 5 million a day), so not in a loop.
- **Database changes** go in `bot/migrations/`; apply with `cd bot && npm run db:remote` before deploying the code that
  needs them. `0004` adds each person's answer total, each book's number of people and the credits index; the
  migration fills them in, and `/admin/recount` rebuilds them along with the parts' counts.
- **The free plan's daily allowance**: D1 allows 5 million rows read and 100,000 rows written a day, from 00:00 UTC
  (01:00 Berlin in winter, 02:00 in summer). Over either, every query fails until then: the bot answers people
  that it is resting until 3:30 Tehran time, and the site shows no numbers. Writes are the tighter one: an answer
  writes about ten rows, so about 10,000 answers a day. The bot warns maintainers on Telegram at 50%, 80%, 95% and
  100%; `/usage` in the bot (maintainers only) shows today's numbers. `npx wrangler d1 info komak-khan` shows the last 24 hours; `npx wrangler d1 insights
  komak-khan --timePeriod 1d --sort-by reads` the heaviest queries. In the Worker's logs (`npx wrangler tail`), each
  request says what it read and wrote, and `OVER READ BUDGET` (with the query) or `OVER WRITE BUDGET` marks one that
  should not be that costly (decision 61).
- **Messages from people** (`/contact`, the site's "پیام به ما") arrive in your Telegram chat with the bot as
  «✉️ پیام تازه #u…». Reply to that message (Telegram's Reply) and the bot sends your answer to them. When the command
  menu changes (a new command), run `/admin/setup` again (section 4).
- **Disputed questions** come to maintainers first in the bot; the export also lists them.
- **Pause** a project: `UPDATE projects SET status = 'paused' WHERE id = '…'` (it disappears from the bot).
- **Takedown** of a book: remove its images, then its questions and answers, and keep the project row as the record:

  ```sh
  curl -X POST -H "x-admin-secret: <ADMIN_SECRET>" https://<domain>/admin/takedown/<project>
  cd bot && npx wrangler d1 execute komak-khan --remote --command "
    UPDATE users SET awaiting_task = NULL WHERE awaiting_task IN (SELECT id FROM tasks WHERE project_id = '<project>');
    DELETE FROM answers WHERE task_id IN (SELECT id FROM tasks WHERE project_id = '<project>');
    DELETE FROM tasks WHERE project_id = '<project>';
    UPDATE projects SET status = 'taken_down' WHERE id = '<project>';"
  ```

- **Takedown requests** arrive as GitHub issues (template "Takedown request"); answer within 7 days. While one is
  looked into, close the parts it names (above) or pause the book.
- **Tests**: `npm test` (aligner, agreement, book folders, dataset card) and `npm run simulate` (the whole bot against a fake Telegram; needs the
  book folder in `$KOMAK_DATA/books/sur-esrafil/`; it builds its own small test books in a temporary folder).

## Costs

Cloudflare's free plan covers a test with friends: 100,000 Worker requests a day, D1's 5 million rows read a day
(picking a question reads a handful; a site visit one row; see DECISIONS 57; `npx wrangler d1 info komak-khan` shows the last 24 hours), 10 GB of R2 (Sur-e Esrafil's ~25,000 question images are roughly 400 MB). The
`/daily` cron sends to 12 people per quarter hour on the free plan's limits, so about 1,150 a day; past that, the
Workers paid plan ($5 a month) and a larger `PER_RUN` in `bot/src/daily.ts`.
