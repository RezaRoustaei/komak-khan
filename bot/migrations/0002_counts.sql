-- Progress is shown on every visit to the site and in /me. Counting every line and question each time read about
-- 70,000 rows per visit, and D1's free plan allows 5 million a day. So each part now keeps its own counts, updated
-- in the same transaction as the answer that changes them (db.ts), and rebuilt from the tables by a recount after
-- an import or a hand edit of the data (POST /admin/recount; the same statement as RECOUNT in shared/counts.ts).

ALTER TABLE parts ADD COLUMN lines          INTEGER NOT NULL DEFAULT 0;   -- printed lines in the part
ALTER TABLE parts ADD COLUMN lines_done     INTEGER NOT NULL DEFAULT 0;   -- lines with their final text
ALTER TABLE parts ADD COLUMN questions      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE parts ADD COLUMN questions_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE parts ADD COLUMN answers        INTEGER NOT NULL DEFAULT 0;   -- answers given, skips not counted

UPDATE parts SET
  lines = (SELECT COUNT(*) FROM pages p JOIN lines l ON l.page_id = p.id
           WHERE p.project_id = parts.project_id AND COALESCE(p.part, '') = parts.part),
  lines_done = (SELECT COUNT(*) FROM pages p JOIN lines l ON l.page_id = p.id
           WHERE p.project_id = parts.project_id AND COALESCE(p.part, '') = parts.part AND l.status = 'done'),
  questions = (SELECT COUNT(*) FROM tasks t WHERE t.project_id = parts.project_id AND t.part = parts.part),
  questions_done = (SELECT COUNT(*) FROM tasks t
           WHERE t.project_id = parts.project_id AND t.part = parts.part AND t.status = 'done'),
  answers = (SELECT COUNT(*) FROM tasks t JOIN answers a ON a.task_id = t.id
           WHERE t.project_id = parts.project_id AND t.part = parts.part AND a.answer <> '');

-- The site's progress, kept for a few minutes so visits read one row (index.ts).
CREATE TABLE site_cache (
  key   TEXT PRIMARY KEY,
  body  TEXT NOT NULL,
  at    INTEGER NOT NULL                             -- unix seconds
);

-- A maintainer's next disputed question, without walking every question of the book.
CREATE INDEX tasks_disputed ON tasks (project_id, id) WHERE status = 'disputed';
