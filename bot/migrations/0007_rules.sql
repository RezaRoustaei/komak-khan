-- The machines settle what is not about the print (import/rules.ts, DECISIONS 78).
-- lines.rules: which rules settled pieces of the line without asking people, e.g. {"fable":1,"gaf":1}; the exports
--   mark these lines. NULL: none.
-- tasks.machine_answer: Fable's reading where it counts as one vote (held-out parts, Fable and two others agreeing):
--   one person who answers the same settles the question.
ALTER TABLE lines ADD COLUMN rules TEXT;
ALTER TABLE tasks ADD COLUMN machine_answer TEXT;
-- tasks.near: JSON [word before, word after] for a word question whose box could not be placed for sure
--   (import/locate.ts): the bot shows the whole line and names the word by its neighbours. NULL: boxed as before.
ALTER TABLE tasks ADD COLUMN near TEXT;
-- tasks.settled_by_rule: set when an open question people had started was settled by a rule instead
--   (import/rework.ts): not people's agreement, so the open answers leave it out. NULL: settled by people.
ALTER TABLE tasks ADD COLUMN settled_by_rule TEXT;
