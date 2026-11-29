-- Two more numbers kept instead of counted (decision 60). Counting them on demand read every answer of a person
-- after each of their answers (for the milestone thanks), and every person on each progress refresh, so the reads
-- grew with the square of how much people did. Filled once here; the bot adds to them as answers come in.
ALTER TABLE users ADD COLUMN answers INTEGER NOT NULL DEFAULT 0;      -- this person's answers, skips not counted
ALTER TABLE projects ADD COLUMN people INTEGER NOT NULL DEFAULT 0;    -- people with at least one answer in the book

UPDATE users SET answers = (SELECT COUNT(*) FROM answers a WHERE a.user_id = users.id AND a.answer <> '');
UPDATE projects SET people = (SELECT COUNT(DISTINCT a.user_id) FROM answers a JOIN tasks t ON t.id = a.task_id
                              WHERE t.project_id = projects.id AND a.answer <> '');

-- The credits list walks only the people who gave a name, most answers first, instead of everyone.
CREATE INDEX users_credits ON users (answers DESC) WHERE credits_name IS NOT NULL;
