// Each part's counts rebuilt from the tables: run after an import and after any hand edit of tasks or lines.
// Between recounts the bot keeps them up to date as answers come in (bot/src/db.ts). Reads every line and question
// once, so it is not for every request (bot/migrations/0002_counts.sql says why).
export const RECOUNT = `/* scan ok: recount */ UPDATE parts SET
  lines = (SELECT COUNT(*) FROM pages p JOIN lines l ON l.page_id = p.id
           WHERE p.project_id = parts.project_id AND COALESCE(p.part, '') = parts.part),
  lines_done = (SELECT COUNT(*) FROM pages p JOIN lines l ON l.page_id = p.id
           WHERE p.project_id = parts.project_id AND COALESCE(p.part, '') = parts.part AND l.status = 'done'),
  questions = (SELECT COUNT(*) FROM tasks t WHERE t.project_id = parts.project_id AND t.part = parts.part),
  questions_done = (SELECT COUNT(*) FROM tasks t
           WHERE t.project_id = parts.project_id AND t.part = parts.part AND t.status = 'done'),
  answers = (SELECT COUNT(*) FROM tasks t JOIN answers a ON a.task_id = t.id
           WHERE t.project_id = parts.project_id AND t.part = parts.part AND a.answer <> '')`;

// The same for the numbers kept about people (bot/migrations/0004_people_counts.sql): each person's answers and
// each book's people. Reads every answer once; for /admin/recount, not for requests.
export const RECOUNT_PEOPLE = [
  `/* scan ok: recount */ UPDATE users SET answers = (SELECT COUNT(*) FROM answers a WHERE a.user_id = users.id AND a.answer <> '')`,
  `/* scan ok: recount */ UPDATE projects SET people = (SELECT COUNT(DISTINCT a.user_id) FROM answers a JOIN tasks t ON t.id = a.task_id
     WHERE t.project_id = projects.id AND a.answer <> '')`,
];
