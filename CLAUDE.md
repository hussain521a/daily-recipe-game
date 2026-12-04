# Daily Recipe Game

Daily competitive recipe game. Every player gets the same dish each day (e.g. chocolate cake) and recreates it by searching an ingredient catalog and adding ingredients and quantities to a virtual mixing bowl. Submissions are graded against a predetermined answer key, which allows daily leaderboards and streaks.

> The design doc is still being refined. Treat this file as a stub and update it as the design firms up.

## Core principle

AI generates the daily answer key **once per day, ahead of time**. Player grading is **deterministic backend code** and never uses AI. Keep AI-generated content separate from gameplay and scoring.

## Stack

- **DB / Auth:** Supabase (Postgres). Schema lives in `supabase/migrations/`, and example data lives in `supabase/seed.sql`.
- **App:** Next.js (App Router) + TypeScript at the repo root.
- **Auth:** players are anonymous Supabase users for now, so every submission has a `user_id`.

## Data model (summary)

- `ingredients` + `ingredient_aliases`: global, reusable catalog. Aliases drive search (`search_ingredients` RPC).
- `daily_games`: one row per date. Status goes `draft → published → completed`.
- `game_ingredients`: **the answer key**. Each row has an importance category (essential/common/optional/bonus) and weight, a target quantity with an acceptable range, and an optional `substitution_group`. The key is locked by a trigger once the game leaves `draft`.
- `recipe_sources`: source recipes and metadata behind each answer key.
- `submissions` + `submission_ingredients`: player attempts, one per player per game.

Quantities are normalized to `g`, `ml` or `count`. `ingredients.density_g_per_ml` is used for g↔ml conversion.

## Security boundaries

- Clients (publishable key) can read only the catalog, published games, and their own submissions.
- `game_ingredients` and `recipe_sources` have no client RLS policies. Only the server reads them, using `SUPABASE_SECRET_KEY` (`lib/supabase/admin.ts`).
- Submissions are scored and inserted server-side in `app/api/submit/route.ts`. Clients never write scores.

## Scoring

The scoring code is in `lib/scoring.ts`. Ingredient points = importance weight × quantity accuracy. The current formula and constants are placeholders and will be tuned after playtesting.

## Planned

AI generation pipeline (scrape 5–10 recipes → normalize → consensus quantities → validate → insert draft → publish), scheduled daily via Supabase Cron or GitHub Actions. Also planned: measuring-tool UI, leaderboards and streaks.
