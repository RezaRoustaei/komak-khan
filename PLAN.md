# Komak-khan plan

## Owner's steps

- Create the bot with @BotFather; put the token in `.env` as `TELEGRAM_BOT_TOKEN` (never in chat or git).
- Pick and buy the domain.
- A Cloudflare account (free) for Workers, D1 and R2.

## Version 1 (before Khana's release)

1. **Data model** in D1: projects, pages, lines, tasks, answers, users (id, reliability, daily setting).
2. **Import** Sur-e Esrafil issue 6 from Khana's proofreading data: each line image, the three readings (Gemini,
   Claude, Khana k5), and the word-level differences that become tasks.
3. **Bot loop**: `/start` (what this is, where answers go, choose a project or random) → a photo with the word boxed
   and buttons → answer → next task. "None of these" asks for the word as a reply.
4. **Agreement**: a task closes at 2 matching answers (3 if the first two disagree); known-answer tasks from lines
   already proofread by the owner and friends.
5. **`/daily`**: N tasks a day at a chosen time; a Cron Trigger sends them.
6. **Export**: closed lines as text per page, and as labelled line images for Khana (test-only for held-out issues).
7. **Landing page**: what it is, the bot link, live progress per project.
8. **Test with the owner's friends** on issue 6, then the rest of Sur-e Esrafil, then launch with Khana.

## Questions to settle with the friends' test

- Word tasks or whole-line tasks: which is faster and more accurate?
- How many answers per task are enough (2 or 3), measured against the owner's proofread lines?
- How many tasks a person does before stopping; what makes them come back.
