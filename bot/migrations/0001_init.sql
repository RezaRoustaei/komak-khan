-- Komak-khan data model, version 1.
--
-- Projects → pages → lines → tasks; answers tie users to tasks. Volunteer data is kept to the minimum CLAUDE.md
-- allows: the Telegram user id, their answers, their known-answer counts (the reliability score), their /daily
-- setting and, only if they give one, a credits name.

-- One OCR project, usually one book or one newspaper run.
CREATE TABLE projects (
  id               TEXT PRIMARY KEY,               -- slug, e.g. 'sur-esrafil'; used in buttons and URLs
  title_fa         TEXT NOT NULL,
  title_en         TEXT,
  about_fa         TEXT,                           -- one or two lines shown in /projects
  -- Agreement rule: a task closes when `answers_needed` weighted answers match; if they disagree, more people are
  -- asked, up to `answers_max`, after which the task is marked disputed for the maintainer.
  answers_needed   INTEGER NOT NULL DEFAULT 2,
  answers_max      INTEGER NOT NULL DEFAULT 3,
  rights_note      TEXT NOT NULL,                  -- every book has one (CLAUDE.md); shown on the progress page
  takedown_contact TEXT NOT NULL,
  -- 'draft' is imported but not shown; 'taken_down' keeps the row so the takedown is on record, while its
  -- images and tasks are deleted.
  status           TEXT NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'open', 'paused', 'done', 'taken_down')),
  sort             INTEGER NOT NULL DEFAULT 0
);

-- A part of a book (an issue, a volume) that is opened to people on its own, so a large book comes a part at a
-- time. Only questions in open parts of open books are asked.
CREATE TABLE parts (
  project_id  TEXT NOT NULL REFERENCES projects(id),
  part        TEXT NOT NULL,                       -- as in the book folder, e.g. '6'; '' for a book without parts
  label_fa    TEXT NOT NULL,                       -- e.g. 'شمارهٔ ۶'
  sort        INTEGER NOT NULL,
  open        INTEGER NOT NULL DEFAULT 0,          -- set by a maintainer (DEPLOY.md), never by the import
  PRIMARY KEY (project_id, part)
);

-- A printed page. Held-out status lives here because it is decided per issue or per book, never per line.
CREATE TABLE pages (
  id          INTEGER PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id),
  ref         TEXT NOT NULL,                       -- the source's page id, e.g. 'p53' (page of the scanned PDF)
  part        TEXT,                                -- issue, volume or chapter as printed, e.g. '6'
  part_page   INTEGER,                             -- page within that part
  label_fa    TEXT,                                -- e.g. 'شمارهٔ ۶، صفحهٔ ۱'
  -- 'test' pages are a held-out evaluation set: the export marks them as test data and they must never enter
  -- Khana's training data.
  split       TEXT NOT NULL DEFAULT 'train' CHECK (split IN ('train', 'test')),
  sort        INTEGER NOT NULL,
  UNIQUE (project_id, ref)
);

-- A printed line, with every machine reading and, once agreed, its final text.
CREATE TABLE lines (
  id          INTEGER PRIMARY KEY,
  page_id     INTEGER NOT NULL REFERENCES pages(id),
  ref         TEXT NOT NULL,                       -- the source's line id, e.g. 'p53-013' or 'p53-m027'
  sort        INTEGER NOT NULL,
  width       INTEGER,                             -- of the line image; NULL when no line was cut (no questions)
  height      INTEGER,
  -- How far the machine readings agree, as the import found it:
  -- 'all' identical, 'marks' same letters (marks or spacing differ), 'two' at least two agree on the letters,
  -- 'differ' no two agree, 'missed' a line a reader saw but the line finder did not cut (no image).
  level       TEXT NOT NULL CHECK (level IN ('all', 'marks', 'two', 'differ', 'missed')),
  suggested   TEXT NOT NULL,                       -- the import's best guess, the base that tasks correct
  -- How to assemble the final text: a JSON array of {"t": agreed text} and {"task": task ref} in reading order.
  parts       TEXT NOT NULL,
  final_text  TEXT,                                -- set when every task on the line is closed
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'skipped')),
  UNIQUE (page_id, ref)
);

-- Each machine's reading of a line, one row per reader, so projects can use any set of readers.
CREATE TABLE readings (
  line_id  INTEGER NOT NULL REFERENCES lines(id),
  reader   TEXT NOT NULL,                          -- e.g. 'gemini', 'claude', 'khana-k5'
  text     TEXT NOT NULL,                          -- '' when the reader had no matching line
  PRIMARY KEY (line_id, reader)
);

-- One question for a person: a doubtful word boxed on a line image, or a whole line.
CREATE TABLE tasks (
  id            INTEGER PRIMARY KEY,
  ref           TEXT NOT NULL UNIQUE,              -- stable across re-imports, e.g. 'sur-esrafil/p53-017/w1'
  project_id    TEXT NOT NULL REFERENCES projects(id),  -- repeated from the line's page so picking a question
  part          TEXT NOT NULL,                          -- needs no join; ids follow reading order within a project
  line_id       INTEGER NOT NULL REFERENCES lines(id),
  -- 'word': choose the reading of the boxed word(s); 'line': choose the reading of the whole line (readings
  -- differ too much to split). With one choice, the buttons read as "yes" / "no, it says something else".
  kind          TEXT NOT NULL CHECK (kind IN ('word', 'line')),
  -- Why people are asked, from the import (see import/align.ts): 'marks', 'majority', 'letters', 'single', 'none'.
  doubt         TEXT NOT NULL,
  -- For 'word' tasks: which words of `lines.suggested` this replaces (0-based, end exclusive, so a split or merged
  -- word can span several), and the estimated box as fractions of the image width, measured from the left edge.
  word_from     INTEGER,
  word_to       INTEGER,
  box_x0        REAL,
  box_x1        REAL,
  image_key     TEXT,                              -- R2 key of the image as sent (with the box drawn)
  tg_file_id    TEXT,                              -- Telegram's id for that photo after the first send
  choices       TEXT NOT NULL,                     -- JSON array of 0-4 distinct readings (0: people type it)
  -- Known-answer tasks are mixed in unseen and score the person; they never close and never count as progress.
  known_answer  TEXT,
  -- Weighted matching answers that close the task, and how many people to ask before calling it disputed.
  answers_needed INTEGER NOT NULL,
  answers_max   INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'disputed')),
  answer_count  INTEGER NOT NULL DEFAULT 0,        -- answers so far, skips not counted
  result        TEXT,                              -- the agreed reading
  CHECK (kind <> 'word' OR (word_from IS NOT NULL AND word_to > word_from))
);
-- Picking the next question walks this index in reading order and stops at the first fit, so it reads a handful
-- of rows rather than every question (D1 is billed by rows read).
CREATE INDEX tasks_pick ON tasks (project_id, part, status, answer_count, id);
CREATE INDEX tasks_known ON tasks (project_id, id) WHERE known_answer IS NOT NULL;
CREATE INDEX tasks_line ON tasks (line_id);

-- A volunteer, keyed by Telegram user id and nothing else about them. Blocking the bot drops them from /daily
-- (daily_count is cleared); their answers stay, since they are already part of agreed text.
CREATE TABLE users (
  id              INTEGER PRIMARY KEY,             -- Telegram user id (also their private chat id)
  -- Reliability, from known-answer tasks only. Weight is derived from these two counts; nobody sees it.
  known_seen      INTEGER NOT NULL DEFAULT 0,
  known_right     INTEGER NOT NULL DEFAULT 0,
  project_id      TEXT REFERENCES projects(id),   -- chosen project; NULL means random
  -- /daily: how many tasks and when, as minutes after midnight Tehran time (UTC+3:30, no daylight saving).
  daily_count     INTEGER,
  daily_minute    INTEGER CHECK (daily_minute BETWEEN 0 AND 1439),
  batch_left      INTEGER,                         -- questions left in today's /daily batch; NULL outside one
  daily_sent_day  INTEGER,                         -- Tehran day number of the last batch sent, so none is sent twice
  awaiting_task   INTEGER REFERENCES tasks(id),   -- "none of these" was pressed: their next text message answers it
  credits_name    TEXT                             -- only if they give one
);
CREATE INDEX users_daily ON users (daily_minute) WHERE daily_count IS NOT NULL;

-- Who answered what. `typed` marks an answer typed after "none of these" rather than chosen; an empty answer is
-- "skip" (not counted for agreement, but the task is not shown to that person again).
CREATE TABLE answers (
  task_id    INTEGER NOT NULL REFERENCES tasks(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  answer     TEXT NOT NULL,
  typed      INTEGER NOT NULL DEFAULT 0,
  -- Needed to answer the friends'-test questions (how long people stay, what brings them back). Day-level
  -- precision would do if the owner prefers less.
  answered_at INTEGER NOT NULL,                    -- unix seconds
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX answers_user ON answers (user_id);
