// Each part's counts rebuilt from the tables: run after an import and after any hand edit of tasks or lines.
// Between recounts the bot keeps them up to date as answers come in (bot/src/db.ts). Reads every line and question
// once, so it is not for every request (bot/migrations/0002_counts.sql says why).
export const RECOUNT = `UPDATE parts SET
  lines = (SELECT COUNT(*) FROM pages p JOIN lines l ON l.page_id = p.id
           WHERE p.project_id = parts.project_id AND COALESCE(p.part, '') = parts.part),
  lines_done = (SELECT COUNT(*) FROM pages p JOIN lines l ON l.page_id = p.id
           WHERE p.project_id = parts.project_id AND COALESCE(p.part, '') = parts.part AND l.status = 'done'),
  questions = (SELECT COUNT(*) FROM tasks t WHERE t.project_id = parts.project_id AND t.part = parts.part),
  questions_done = (SELECT COUNT(*) FROM tasks t
           WHERE t.project_id = parts.project_id AND t.part = parts.part AND t.status = 'done'),
  answers = (SELECT COUNT(*) FROM tasks t JOIN answers a ON a.task_id = t.id
           WHERE t.project_id = parts.project_id AND t.part = parts.part AND a.answer <> '')`;
