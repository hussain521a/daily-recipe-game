# Daily Recipe Game

Daily competitive recipe game: every player gets the same dish and recreates it from an ingredient catalog. Submissions are scored against a predetermined answer key.

Stack: Next.js (TypeScript) + Supabase (Postgres, Auth).

## Prerequisites

- Node.js 22+ (20 works but is deprecated by `@supabase/supabase-js`)
- [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
- Docker Desktop (for the local database)

## Run the app

```bash
npm install
cp .env.example .env.local   # then fill in the values (see below)
npm run dev                  # http://localhost:3000
```

`.env.local` values:

| Variable | Local (`supabase status`) | Hosted (Dashboard → Project Settings → API Keys) |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54321` | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key | Publishable key |
| `SUPABASE_SECRET_KEY` | Secret key | Secret key (server only, never expose) |

## Local database

```bash
supabase start      # starts Postgres, Auth, API in Docker; applies migrations + seed
supabase status     # prints URLs and keys
supabase db reset   # drop and rebuild from supabase/migrations + supabase/seed.sql
supabase stop
```

- Schema changes go in a new migration: `supabase migration new <name>`, then edit the file in `supabase/migrations/` and run `supabase db reset`.
- Studio (DB browser) runs at http://127.0.0.1:54323.
- `npm run db:types` regenerates TypeScript types from the linked project.

> **Troubleshooting:** if `supabase start` fails to pull an image such as `postgrest:v17.1`, delete `supabase/.temp/rest-version` (or the other `*-version` file it names) and retry. Linking caches the hosted service versions, and some of them have no matching Docker image.

## Push to hosted Supabase

```bash
supabase login
supabase link --project-ref <project-ref>
supabase db push --remote --dry-run          # preview pending migrations
supabase db push --remote                    # apply migrations (asks for confirmation)
supabase db push --remote --include-seed     # also run seed.sql (example data; only on a fresh DB)
```

`--remote` is required: without it, `db push` (CLI v3+) targets the local stack.

Also enable **Anonymous sign-ins** on the hosted project (Dashboard → Authentication → Sign In / Providers). Players sign in anonymously.

## Local Supabase setup (first time)

### Prerequisites
- Docker Desktop (must be running)
- Supabase CLI: `scoop install supabase` (Windows) or `brew install supabase/tap/supabase` (macOS)
- Node.js (for the app)

### Start the local database
```bash
supabase start      # first run downloads images and takes a few minutes
supabase db reset   # applies all migrations in supabase/migrations and runs seed.sql
```
`supabase start` prints the local API URL, anon key and Studio URL (http://localhost:54323).

### Environment variables
Copy `.env.example` to `.env.local` and fill in the local URL and anon key from `supabase status`. Never commit `.env` files.

### Making schema changes
- Never edit tables in the hosted dashboard. Every change goes through a migration.
- Create one with `supabase migration new <name>`, or after changing things in local Studio run `supabase db diff -f <name>`.
- Check that it works with `supabase db reset`, then commit the migration file.
- Only maintainers push to production (`supabase link` then `supabase db push`).

### Troubleshooting
- `ECONNREFUSED 127.0.0.1:54322`: Docker isn't running, or you haven't run `supabase start`.
- Image "not found" errors: delete `supabase/.temp/` and run `supabase start` again.
- Stop everything with `supabase stop`.