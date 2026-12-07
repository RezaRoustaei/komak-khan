-- Lines a book keeps in its text but out of everything Khana trains or is tested on (book.json `not_for_khana`,
-- e.g. Sur-e Esrafil p194's Turkish verse; DECISIONS 73). The exports read book.json; the server does not have
-- the book folder, so the nightly open answers (src/open.ts) need the mark here. Set by import/build.ts and
-- import/update.ts.
ALTER TABLE lines ADD COLUMN not_for_khana INTEGER NOT NULL DEFAULT 0;
