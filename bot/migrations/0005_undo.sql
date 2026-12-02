-- Undo: someone took an answer back to give another. While the row is here, their next answer to that question
-- replaces the one they took back, so it does not count toward a /daily batch or bring another question with it.
-- Removed when they answer it again, or when the question comes to them afresh.
CREATE TABLE redo (
  user_id  INTEGER NOT NULL,
  task_id  INTEGER NOT NULL,
  PRIMARY KEY (user_id, task_id)
) WITHOUT ROWID;
