# Decisions made on the owner's behalf

Made while the owner was away (from 2026-11-28), to keep building. Each one can be changed; the place to change it
is named. **Open** items block going live or need the owner's word.

## Open: needed before going live

1. **Publishing the repository**: before the first push the local history was squashed into one commit, authored
   with the owner's GitHub noreply address, and a line naming the owner's other work was reworded (2026-11-29).
2. **Takedown contact** (settled 2026-11-29): the pinned issue
   https://github.com/RezaRoustaei/komak-khan/issues/1, with the "Takedown request" template; it is in
   `book.json`, and the book builds.
3. **Bot token, Cloudflare account, domain.** See `DEPLOY.md`.

Settled by the owner (2026-11-29): the rights note (in `book.json`); spacing-only questions off; one person
checks where two machines agree; known answers from maintainers; «خوانا»; the launch line; Tehran time for /daily.

## Data kept

4. **Answer times are stored** (`answers.answered_at`, to the second). Not on CLAUDE.md's list, but needed to
   learn how long people stay and what brings them back. Could be cut to the day, or dropped.
5. **Blocking the bot stops `/daily` but keeps the person's answers**, since they are already part of agreed text.
   "Dropped" could instead mean deleting the user row (answers would then need to lose their user id).
6. **A `/daily` batch counter** (`users.batch_left`) is kept with the daily setting, so a batch stops at N.

## How questions are made (import)

7. **Who decides what needs people.** Per doubtful piece of a line (`import/build.ts`, `answersFor`):
   all readers agree → no question; only marks differ → 1 person; all but one reader agree → 1 person confirms or
   overrules; no majority → 2 of up to 3 (the book's setting); one reader only → 2 of up to 3; nobody could read
   it → typed, 2 of up to 4. Spacing-only differences are settled by the majority (`ask_spacing: false`, the
   owner's choice) where one spacing has a majority; a tie is asked, of one person. For the whole paper with
   three readers (2026-11-29): 25,819 questions from 20,199 lines (2,515 lines need none): 21,935 for one person,
   3,372 for two, 512 where only one reader could read the word.
8. **Neighbouring doubtful words are one question**, boxed together.
9. **Whole-line questions** when a doubtful piece is over 4 words or doubtful pieces cover over 60% of the line
   (330 questions). Long lines are shown cut in two at a word gap and stacked, because Telegram shrinks or refuses
   very wide photos.
10. **Choices are shuffled** (fixed per question), not "most machines first", so that tapping the top button is not
    a shortcut that known-answer checks would miss.
11. **Box placement:** words are matched to clusters of ink on the line (allowing for ornaments at the ends), not
    just placed by character share. 12 random questions all boxed the right word; some boxes include a neighbour's
    edge or an ornament.
12. **Question image:** the boxed word with about five line-heights of context, enlarged to at least 110 px high.
13. **Lines Khana's line finder missed** (148 in the whole paper, no image) get no questions; they are exported as
    machine text, marked unchecked.

## How answers count (bot)

14. **Weights:** a person's answer counts (right + 2) / (seen + 2) of their known-answer checks, capped at 1: full
    for newcomers, 0.58 for someone with 5 of 10 right. A question closes when one reading's weighted support
    reaches the number needed and leads; at the most people allowed it closes if all agreed, else it is
    **disputed**. (`bot/src/agreement.ts`)
15. **Known answers come from maintainers.** There is no proofread gold set for these issues yet, so a
    maintainer's answer (ids in the `MAINTAINER_IDS` secret) settles a question at once and makes it a
    known-answer check for everyone else. Known-answer questions are shown at random: 1 in 4 until a person has
    done 5, then 1 in 12. Until maintainers have answered some, nobody's weight changes.
    **Alternative:** import the owner's and friends' proofread lines as known answers instead.
16. **Maintainers see disputed questions first**, then the normal queue.
17. **Order of questions:** questions someone has started come first, then fresh ones, both in reading order, so
    lines and pages finish one by one rather than everywhere at once.
18. **"Skip" (نمی‌دانم، بعدی)** is a button on every question; a skip is stored as an empty answer so the question
    does not come back to that person, and does not count.
19. **One-choice questions** (only one reader could read it) show "بله" / "نه، چیز دیگری است".
20. **Whole-line questions** show the readings as a numbered list in the caption and number buttons.
21. **Typed answers** are tidied (spaces, Arabic ي/ك to Persian, tatweel) but otherwise kept as typed; up to 80
    characters for words, 300 for lines.
22. **Thanks at milestones** (10, 25, 50, 100, 250 … answers).

## /daily

23. **Choices:** 3, 5, 10 or 20 questions; at 08:00, 12:00, 17:00 or 21:00 **Tehran time**. Telegram does not tell
    us anyone's time zone and most volunteers are likely in Iran; people elsewhere pick the Tehran hour that suits
    them. A time already past today starts tomorrow.
24. **Sending:** a cron every 15 minutes sends to up to 12 due people per run (free-plan limits), so a batch can
    arrive up to ~15 minutes late, more if very many people chose the same hour. A batch never comes twice a day.

## Bot and site

25. **`/start` links per book:** `t.me/<bot>?start=sur-esrafil` opens that book directly; the site uses them.
26. **Commands:** /next, /projects, /daily, /me, /name (credits name, up to 40 characters; "/name -" removes it),
    /help.
27. **Nothing is stored at /start**; the user row is created at the first choice or answer.
28. **The site is served by the same Worker** at the same domain (one deploy, no cross-site requests). It loads no
    outside fonts or scripts, so visits are not reported to anyone.
29. **Site tagline:** «خوانا هنوز باید بهتر شود؛ بیایید «صور اسرافیل» را با هم دوباره بخوانیم.», my translation of
    the launch line. Edit in `site/index.html`.
30. **Progress shows both numbers:** lines done, and how many of those were accepted because all three machines
    read them identically (83), so the public number does not overstate what people checked.
31. **Credits list** shows only names people gave with /name, most answers first; no counts next to names.
32. **Bot username** on the site is `PLACEHOLDER_bot` until the bot exists.
35. **How many books:** none open → the bot and site say so; one → "فعلاً فقط «…» آمادهٔ خواندن است" and the
    first question at once, with nothing stored until the first answer (with one book there is nothing to
    remember); several → the list and «فرقی نمی‌کند». When the chosen book has no questions left for someone, the
    other open books that still have some are offered as buttons.

## Export

33. **Unchecked lines in the page text** appear as the machines' suggested text, so a page reads through;
    `lines.jsonl` marks which lines are checked. Training/test files hold only agreed lines with an image.
34. **Lines all three machines read alike go into the test set too** (they are agreed), marked
    `machines_agreed` in `lines.jsonl`; Khana's evaluation may want to leave them out or weigh them differently.

## The whole paper (2026-11-29)

36. **Pages left out:** scan pages 1-10 (the reprint's front matter and modern preface) and 293-298 (plate, blank
    sheets, and a 1955 note on Dehkhoda on 295 and 297). Not the 1907-09 paper, and not covered by the rights
    note. The book is scan pages 11-292.
37. **Issues from the printed heads**, not the 8-page formula: the formula is off before issue 9 (issue 2 has 10
    pages, 7-8 is a 16-page double issue). The prepare script stops unless issues 6, 17, 31 land on exactly
    53-60, 141-148, 253-260; they do. Scan page 108 (head says 11) is page 8 of issue 12.
38. **Yverdon issues** (scan pages 269-292) are parts `y1`-`y3`, labelled «ایوردون، شمارهٔ …».
    `about_fa` now says «روزنامهٔ میرزا جهانگیرخان و دهخدا: تهران ۱۲۸۶ تا ۱۲۸۷ خورشیدی، و سه شمارهٔ ایوردون سوئیس در
    ۱۲۸۸»; edit it in `book.json`.
39. **Readers' letter forms** (Arabic ي ك ى, Arabic-Indic digits) are stored in the Persian forms; otherwise
    Gemini's encoding alone would have made hundreds of questions.
40. **A stuck reader is left out for that page** when it has more than 1.5× the page's line boxes + 10 (only
    Gemini on page 224). Repeated lines alone do not count: Dehkhoda's verses have refrains (pages 147, 203).
41. **Matching page text to Khana's boxes** is by content, order-free; weak or very unequal pairs stay unmatched
    and the box keeps only the readings that did match. Lines a reader saw that no box holds (148) are kept as
    text without questions.
42. **Reading order** of lines comes from Claude's page text, else Gemini's; boxes neither matched go after the
    nearest matched box above them in the same column.
43. **`--check`** reports readiness and counts and writes nothing; the question preview (`import/preview.ts`)
    needs a real build, so it waits for the takedown contact.

## A part at a time, and the open dataset (2026-11-29)

44. **The /start and site wording** is the owner's, with its cut-off word read as «بی‌نام و با پروانهٔ آزاد CC0»
    (anonymously, under CC0). /start keeps one sentence on how a question works.
45. **Parts open from `book.json`'s `open_parts`** on first import (Sur-e Esrafil: 6, 17, 31); later a maintainer
    opens or closes parts with `/admin/parts/…`. Questions come from the **earliest open part first**, so issue 6
    finishes before 17 is asked, rather than all three at once: pages finish sooner and progress reads clearly.
    Books without an open part are not offered at all.
46. **`/me` lists the open parts** of the person's chosen book (or of every open book, for "random"), lines done of
    lines. The site shows a thin bar per open part under the book's bar.
47. **The dataset holds settled lines only**, with the plain line image (not the boxed question image). Lines the
    machines all read the same are included as `settled_by: machines`; `people` counts distinct people who answered
    any question on the line (maintainers and known-answer checks included). Page text is built from settled lines
    only, never machine guesses, and says whether the page is complete.
48. **Dataset versions are fixed**: named by date unless `--version` is given, never rewritten once complete, so a
    published version stays what it was. The card lives in the book folder (`dataset-card.md`), with the version's
    numbers added on export; the card for Sur-e Esrafil is a draft for you to read.
49. **`contributors.txt`** lists names given with /name by people who answered in that book, most answers first.
50. **Takedown and released data**: the pinned issue says we act within 7 days, questions stop meanwhile, and text
    already released stays in released versions but is left out of later ones. Change it there if you want
    otherwise.

51. **A spacing tie is asked, not settled**: when every reader spaces a word differently there is no majority, and
    the first reader's spacing had been taken. It is now a one-person spelling question (479 of them).

## After the first live test (2026-11-29)

52. **«متن نیست» on every question**, beside skip: line finders box ornaments, rules and stains too. It is an
    answer like any other, agreed the same way; a piece settled as not text is left out of the line, and a line
    that is all not-text has empty text and is left out of the dataset (it still counts toward its page being
    complete).
53. **Typing is said on the button**: «✍️ هیچ‌کدام، می‌نویسم», and «✍️ نه، می‌نویسم» on yes/no questions.
54. **`/next` while the bot waits for typing is a skip**, so the question does not come straight back (it did).
55. **«�» in a reading is unreadable**: Khana writes it for marks it could not decode. The converter turns such a
    word into `[؟]`, and the import refuses a book that still has one. 144 lines were rebuilt in the live
    database with a patch checked locally to give the same result as a fresh import; nobody had answered on them.

## Landing page and the read limit (2026-11-29)

56. **The site is an editorial page, not a form**: paper and ink (Floema's palette), Vazirmatn served from the site
    (OFL), the paper's name large behind one real line from issue 6, and the bot's idea played once: the box draws
    round «هزار», the two readings appear, one is picked. Little text; no outside fonts, scripts or trackers. The line
    image is served from R2 under `site/`, which `/media/` alone can reach.
57. **Progress comes from kept counts, not counting**: on the day of launch D1's free 5 million rows a day ran out
    (mostly the import and patches, but every site visit counted all lines and questions, ~66,000 rows). Each part now
    keeps its counts, changed in the same transaction as the answer; a recount rebuilds them after an import or a
    hand edit, and the simulation checks the two agree. The site's numbers are kept ten minutes, with their date.
    Railway was offered as a backend; one platform is simpler, and the Workers paid plan ($5) is the next step if
    the free limits are outgrown.
58. **The page follows the owner's second ChatGPT mockup**: aged paper, the stamped «کمک‌خوان» logo, a pink stamp
    button, the real line on a torn clipping, and engraved illustrations. Logo and illustrations are cut from the
    owner's generated images (`site/img/`, ink made transparent); the paper, tear and stamp edge are drawn in CSS and
    SVG. The first version (decision 56) was rejected as ugly.
59. **Sur-e Esrafil is the first project, not the only one**: the page says so and asks people to suggest books, send
    scans or material, or help otherwise. "Write to us" runs through the bot (`/contact`, or the site's button):
    the person's next message is copied to the maintainers, tagged `#u<id>`, and a maintainer's reply to it goes back
    through the bot. Only an on/off flag is kept; any command cancels it. The owner's own account stays private.
60. **No count that grows with people is computed per request** (migrations/0004): each person's answer total and
    each book's number of people are kept and added to as answers come in, like the parts' counts (decision 57).
    Before, the milestone thanks counted all of a person's answers after each answer (2,000 answers meant 2,000
    rows read for the next one), the site counted every person per book, and the credits counted every named
    person's answers. On the free plan's 5 million reads a day, a few keen volunteers alone could stop the bot.
    `/admin/recount` rebuilds these too. Every request now reads a handful of rows, whatever the size of the crowd.
61. **Every request is held to a read budget** (on D1; on Railway it became the plan check of decision 63): the Worker counts the rows each request reads
    and logs it; over 200 rows (1,500 for the site's numbers, worked out at most every ten minutes) it logs
    `OVER READ BUDGET` with the heaviest query. The simulation fails on that line, after first filling the database
    with 400 more people and one volunteer who has answered every question, so a query whose cost grows with the
    data is caught before it ships. Admin routes (a recount) are exempt. To keep within it, finding someone's next
    question now looks at small windows of 12 questions instead of walking past everything they have answered or
    skipped (a keen volunteer far ahead of others made that walk grow with their history), prefers questions
    nearest to settled, and the credits list walks an index of named people only. A separate counting service
    (Railway) was considered and not built: a second copy of the numbers that can drift, and one more thing that can
    go down, for no fewer reads than keeping the counts in D1 as answers arrive. Writes are held to 40 rows a request
    the same way.
62. **The bot stays on the free plan and watches its own allowance** (replaced the same day by decision 63): the owner chose not to pay for Workers. D1
    allows 5 million rows read and 100,000 written a day; writes bind first, at about ten rows an answer, so about
    10,000 answers a day (Sur-e Esrafil needs some 60,000 in all). The cron asks Cloudflare's analytics API (not D1,
    so it costs nothing and works when D1 is out) every quarter hour and tells the maintainers on Telegram once at
    each of 50%, 80%, 95% and 100% a day; `/usage` (maintainers only, not in the menu) and `/admin/usage` show the
    numbers. Its token may only read analytics. When D1 fails, the bot still answers: past the allowance it says it
    is resting until 3:30 Tehran time, otherwise that something went wrong; the site's numbers return a 503 that
    the page already handles. The answer given at that moment is lost, and the person is told.
63. **The bot moved to Railway, all of it** (2026-11-29): the owner already pays for Railway and did not want a
    second bill, nor a bot that stops when a free daily allowance runs out. One Node server (`bot/server.ts`, no
    packages: Node runs the TypeScript and has SQLite built in) with the database as one SQLite file and the line
    images as files, both on the service's volume. SQLite, not Postgres: D1 was SQLite, so every query, migration
    and test carried over unchanged behind a small layer with D1's interface (`bot/src/sqlite.ts`); for one server
    and tens of thousands of rows it is the faster and simpler choice. One replica, since the file is on one
    volume; a deploy is a few seconds' restart, and Telegram holds updates meanwhile. Without row limits the bot
    is still held to reading little: each query's plan is checked the first time it runs, and a full scan, count
    or sort of a big table is logged as `BAD PLAN` (the simulation fails on it, after padding the database with a
    busy day; a unit test proves the check catches today's mistakes); slow queries are logged too. The usage
    watcher went with D1. The server backs up the database every night to the volume (seven kept), Railway's
    volume backups keep copies off it, and `/admin/restore` takes a backup or an SQL dump. Hand SQL goes through
    `tools/sql.ts` (reads on a read-only connection). The data came over from D1 with wrangler's export, with
    Telegram's webhook removed for the minutes in between so no update was dropped.

## The site, undo and open answers (2026-11-29/30)

64. **Cloudflare is gone**: the Worker, the D1 database and the R2 bucket were deleted (the bucket on 2026-11-30,
    once an expiry rule had emptied it). Nothing of Komak-khan is left on Cloudflare.
65. **The hero is a canvas story of one real line** (`site/js/story.js`, Sur-e Esrafil issue 2, line p24-050): the
    machines read it with a confidence per word, doubt the boxed word, offer readings, one is chosen, and the line
    falls into 0s and 1s and comes back typed. The owner's choices: the real scan made a little yellow, no sweep
    line, the pink box stays, digits all in ink, the typed line drawn crisp in Amiri. The line image is not in the
    repository: it is on the volume, served at `/media/line-p24-050.jpg`. It sits on one card with its source, so it
    reads as one thing.
66. **Undo** (migration 0005): every answered question keeps one button, «↩️ برگرداندن». It takes the answer back,
    returns every count it moved, works the question's outcome out again (which can reopen the question and its
    line), and puts the choices back on the same message. The answer given again does not count toward a /daily
    batch or bring another question (table `redo`). A maintainer's undo clears the known answer theirs had made;
    reliability scores others got from it meanwhile stay.
67. **Only people's work is published, and the server does it** (owner: "all we need to publicize are what people
    contribute and not what we paid for"): every night and at start-up, `bot/src/open.ts` writes each open book's
    settled questions, as the image shown and the agreed reading, to `/open/<book>-answers.zip` and `.jsonl`, held-out
    questions apart as test. Machine readings and lines the machines settled alone are not published. Files in
    `open/` the run did not write are removed. A fuller dataset version made by hand
    (`export/dataset.ts`) was put up for an hour and withdrawn for this reason.
68. **The page shows, rather than promises, that the data is open**: a link under the button with the live count of
    solved questions, the latest lines people settled (question image and the line it became), and the download
    files. Wording is the owner's: headline «دیجیتال کردن متن‌های چاپی فارسی», their intro and three steps,
    «بدون نیاز به ثبت‌نام · پاسخ‌ها با مجوز CC0 در دسترس عموم قرار دارند», «تمامی داده‌ها و متون آزاد و رایگان‌اند».
69. **Komak-khan first, Sur-e Esrafil as its first active project**: a «پروژه‌های فعال» section with a card per open
    project, and a section on Khana, whose button goes to the message chat until Khana's site exists.
70. **The robot reader** (`design/robot2.png`, the owner's woodcut-style drawing) replaced the old reader picture,
    turned into the same black ink on transparent as the pen and the bundle.

## Fable, the live update and the export marks (2026-12-02)

71. **Fable is the fifth reader of Sur-e Esrafil**, stored verbatim (its «word؟» flags, Arabic ك, printer's errors
    as printed): `import/prepare/add-reader.ts`, details in `notes/sur-esrafil.md`. The agreement level ignores ؟
    flags and counts ک/گ and dashes or brackets as marks. The owner said go to the 755 changes of `suggested` where
    the majority of Claude, Gemini and Fable on the letters differed from it.
72. **A live book is updated in place, never re-imported** (`import/update.ts`): only lines nobody has worked on
    are re-planned, in one SQL update that keeps every answer; tried on a copy first. Shipped 2026-12-02 ~03:07
    Berlin, with a pause message before and an all-clear after (`tools/broadcast.ts`). ک/گ-only differences now go
    to people.
73. **p194's Turkish verse stays out of Khana's exports** (owner, 2026-12-01): book.json `not_for_khana` lists the
    59 lines; the text keeps them. The server's nightly open answers (`bot/src/open.ts`) do not read book.json, so
    the mark is also kept in the database (`lines.not_for_khana`, decision 76).
74. **People answer by sense, not ink** (owner: "people are scoring what is the correct thing, not what it's
    typed"), and the owner judged a hint in the bot too late. So the exports keep the lines where people chose
    between ک and گ and mark them `gaf_by_people` (owner chose this); Khana's training decides. 504 questions on 498
    lines differ only in ک/گ.
75. **The edition list (printer's errors) is parked** (owner: "log this for later. no time now. but don't lose
    it"): 1,575 proposals from Fable's ؟ flags, kept outside the repository with the plan for picking it up.
    Nothing is written to the book without the owner's go.
76. **The open answers follow the exports' two marks** (GitHub issue #2, 2026-12-07): `lines.not_for_khana` is set by
    the import and by `import/update.ts` from book.json, and the nightly open answers leave those lines out; a
    question where people chose between ک and گ carries `gaf_by_people` there too, worked out from its choices.
77. **Calls to Telegram are tried again** (2026-12-07): about ten a day failed on the network (connection timed
    out or reset), leaving the person's button spinning with no next question though the answer was saved. A call
    now has 15 seconds, and one that failed on the network is tried twice more (after 0.5 and 2 seconds); the server
    also gives each of Telegram's addresses a second to connect instead of Node's 250 ms. A rare double message is
    the price.
78. **The machines settle what is not about the print** (owner, 2026-12-07, after the evidence below). Rules in
    `import/rules.ts`: differences only in spacing, punctuation or letter forms take Fable's line; only ک/گ, Fable's
    reading (by sense), marked `gaf_by_fable`; Fable plus at least two other machines agreeing (spacing,
    punctuation and ک/گ aside) settles the piece in training parts (marked `by_fable`), while in held-out parts
    (6, 17, 31) Fable counts as one vote, so one matching person settles it; what only Khana read is left out
    (ornaments, specks, page headings). Choices that differ only in spacing or ک/گ are merged. Owner: "we are
    restoring an old print and we are not allowed to change their writing. we can change their typography": so
    hamza, madda and vowel marks are never folded (سؤ stays سؤ). Evidence: 20 random Fable-plus-two questions all
    right (owner checked); all 104 disagreements with 1,135 answers looked at, at most 2 possible Fable misreads,
    the rest bad boxes, spacing, dots and spelling; Opus read 50 more blind, 47 the same, the other 3 a spelling
    point (ة/هٔ) and an unsure name. Questions: about 26,700 before, about 7,300 after.
79. **Boxes are anchored on the words around them** (owner: "go through all boxes and make sure we are not
    fucking shit up"). Splitting the ink by letter counts put boxes on the wrong word or half a word. Now
    Tesseract (Persian model, `$KOMAK_DATA/tessdata`) reads each line with a question, its words are matched to
    ours, and a doubtful word's box is the space between its two neighbours where both were found (`import/
    locate.ts`). On 40 random questions, 20 of 21 sure boxes were exact (the miss, a number, is fixed). Where a box
    is not sure, the bot shows the whole line and names the word by its neighbours ("میان «…» و «…» چه
    نوشته؟"). Questions people had already started keep their answers (`import/rework.ts`).
    Every word question shows the whole line with the box drawn on it, never a crop (owner: a few words cut out
    were "pretty much impossible to guess" without the sentence); a long line is cut in two only between words
    Tesseract found. The Turkish lines on page 194 are set aside (disputed) for a reader of Turkish, since the
    bot's people read Persian.

## Stopped (2026-12-19)

80. **The bot is stopped and its Railway project deleted** (owner: "remove it from railway/stop it in railway so we
    don't pay more money"). In its three weeks 3 people answered 2,546 times, the last on 2026-12-09; nothing came
    after, so the server was paid for doing nothing. Before it went: a final copy of the database and a final export
    (train 13,295 lines, test 1,148), kept outside the repository with the owner's other copies; every question
    image checked to exist in the build folder; a goodbye message to the 3 people (1,686 questions closed, 14,879 of
    20,204 lines read); the webhook removed. Open at the end: 497 questions in the held-out issues 6, 17 and 31 and
    4,969 in the other issues, never shown to people. The bot comes back with Khana's release, when there are people
    to ask: DEPLOY.md, "Coming back".

## For your review

- `node import/preview.ts sur-esrafil 60` writes `$KOMAK_DATA/build/sur-esrafil/preview.html`: 60 questions spread
  over the three issues, shown as the bot will show them (image, wording, buttons, why each was asked). It stays on
  your machine.
