-- "Write to us" (/contact, or the site's button): the person's next message goes to the maintainers. Only this
-- flag is kept; the message itself is copied to the maintainers in Telegram and stored nowhere here.
ALTER TABLE users ADD COLUMN writing_to_us INTEGER NOT NULL DEFAULT 0;
