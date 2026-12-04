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
