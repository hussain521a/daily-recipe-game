-- Daily Recipe Game: initial schema
-- Global ingredient catalog + per-day answer keys + player submissions.
-- Quantities are stored in normalized base units: g, ml, count.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.measure_unit as enum ('g', 'ml', 'count');
create type public.ingredient_type as enum ('dry', 'liquid', 'countable', 'fat', 'other');
create type public.game_status as enum ('draft', 'published', 'completed');
create type public.importance_category as enum ('essential', 'common', 'optional', 'bonus');

-- ---------------------------------------------------------------------------
-- ingredients: global, reusable catalog
-- ---------------------------------------------------------------------------
create table public.ingredients (
  id               bigint generated always as identity primary key,
  name             text not null,
  category         text not null,                 -- baking, dairy, spices, vegetables, ...
  default_unit     public.measure_unit not null,
  ingredient_type  public.ingredient_type not null,
  density_g_per_ml numeric check (density_g_per_ml > 0), -- optional, for g <-> ml conversion
  created_at       timestamptz not null default now()
);
create unique index ingredients_name_key on public.ingredients (lower(name));
create index ingredients_category_idx on public.ingredients (category);

-- ---------------------------------------------------------------------------
-- ingredient_aliases: search normalization (cacao -> cocoa powder, ...)
-- ---------------------------------------------------------------------------
create table public.ingredient_aliases (
  id            bigint generated always as identity primary key,
  ingredient_id bigint not null references public.ingredients (id) on delete cascade,
  alias         text not null
);
create unique index ingredient_aliases_alias_key on public.ingredient_aliases (lower(alias));
create index ingredient_aliases_ingredient_idx on public.ingredient_aliases (ingredient_id);

-- ---------------------------------------------------------------------------
-- daily_games: one row per daily challenge
-- ---------------------------------------------------------------------------
create table public.daily_games (
  id                 bigint generated always as identity primary key,
  game_date          date not null unique,
  dish_name          text not null,
  description        text,
  difficulty         smallint check (difficulty between 1 and 5),
  servings           integer not null default 1 check (servings > 0), -- serving size the answer key is normalized to
  status             public.game_status not null default 'draft',
  generation_version text,                        -- AI pipeline version / 'manual'
  generation_meta    jsonb not null default '{}'::jsonb,
  published_at       timestamptz,
  created_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- recipe_sources: recipes used to build a game's answer key (transparency/debugging)
-- ---------------------------------------------------------------------------
create table public.recipe_sources (
  id         bigint generated always as identity primary key,
  game_id    bigint not null references public.daily_games (id) on delete cascade,
  url        text,
  title      text,
  servings   integer check (servings > 0),
  raw_data   jsonb,                               -- extracted ingredients/quantities as scraped
  created_at timestamptz not null default now()
);
create index recipe_sources_game_idx on public.recipe_sources (game_id);

-- ---------------------------------------------------------------------------
-- game_ingredients: the daily answer key
-- ---------------------------------------------------------------------------
create table public.game_ingredients (
  id                  bigint generated always as identity primary key,
  game_id             bigint not null references public.daily_games (id) on delete cascade,
  ingredient_id       bigint not null references public.ingredients (id) on delete restrict,
  importance_category public.importance_category not null,
  importance_weight   numeric not null check (importance_weight >= 0),
  target_quantity     numeric not null check (target_quantity > 0),
  target_unit         public.measure_unit not null,
  acceptable_min      numeric check (acceptable_min >= 0),
  acceptable_max      numeric,
  source_prevalence   numeric check (source_prevalence between 0 and 1), -- fraction of source recipes containing it
  substitution_group  text,                       -- rows sharing a group are interchangeable
  unique (game_id, ingredient_id),
  check (acceptable_min is null or acceptable_min <= target_quantity),
  check (acceptable_max is null or acceptable_max >= target_quantity)
);
create index game_ingredients_ingredient_idx on public.game_ingredients (ingredient_id);

-- Answer keys are locked once a game leaves 'draft'.
create function public.prevent_locked_answer_key_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.game_status;
begin
  select status into v_status
  from public.daily_games
  where id = coalesce(new.game_id, old.game_id);

  if v_status is distinct from 'draft' then
    raise exception 'Answer key for game % is locked (status: %)', coalesce(new.game_id, old.game_id), v_status;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger game_ingredients_lock
before insert or update or delete on public.game_ingredients
for each row execute function public.prevent_locked_answer_key_change();

-- Stamp published_at when a game is published.
create function public.set_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and old.status = 'draft' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;

create trigger daily_games_set_published_at
before update of status on public.daily_games
for each row execute function public.set_published_at();

-- ---------------------------------------------------------------------------
-- submissions: one attempt per player per game
-- ---------------------------------------------------------------------------
create table public.submissions (
  id                      bigint generated always as identity primary key,
  user_id                 uuid not null references auth.users (id) on delete cascade,
  game_id                 bigint not null references public.daily_games (id) on delete cascade,
  score                   numeric not null check (score between 0 and 100),
  score_breakdown         jsonb not null default '{}'::jsonb,
  submitted_at            timestamptz not null default now(),
  completion_time_seconds integer check (completion_time_seconds >= 0),
  unique (user_id, game_id)
);
create index submissions_game_score_idx on public.submissions (game_id, score desc);

-- ---------------------------------------------------------------------------
-- submission_ingredients: what the player put in the bowl
-- ---------------------------------------------------------------------------
create table public.submission_ingredients (
  id            bigint generated always as identity primary key,
  submission_id bigint not null references public.submissions (id) on delete cascade,
  ingredient_id bigint not null references public.ingredients (id) on delete restrict,
  quantity      numeric not null check (quantity > 0),
  unit          public.measure_unit not null,
  unique (submission_id, ingredient_id)
);
create index submission_ingredients_ingredient_idx on public.submission_ingredients (ingredient_id);

-- ---------------------------------------------------------------------------
-- Ingredient search (name or alias), used by the client
-- ---------------------------------------------------------------------------
create function public.search_ingredients(q text, max_results integer default 20)
returns table (
  id              bigint,
  name            text,
  category        text,
  default_unit    public.measure_unit,
  ingredient_type public.ingredient_type,
  matched_alias   text
)
language sql
stable
set search_path = ''
as $$
  select distinct on (i.id)
    i.id, i.name, i.category, i.default_unit, i.ingredient_type,
    case when i.name ilike '%' || q || '%' then null else a.alias end as matched_alias
  from public.ingredients i
  left join public.ingredient_aliases a on a.ingredient_id = i.id
  where length(trim(q)) > 0
    and (i.name ilike '%' || q || '%' or a.alias ilike '%' || q || '%')
  order by i.id, (i.name ilike '%' || q || '%') desc
  limit max_results;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- Answer keys (game_ingredients) and recipe_sources have no client policies:
-- only the server (secret key) reads them. Submissions are written by the
-- server after scoring, so clients can only read their own.
-- ---------------------------------------------------------------------------
alter table public.ingredients            enable row level security;
alter table public.ingredient_aliases     enable row level security;
alter table public.daily_games            enable row level security;
alter table public.recipe_sources         enable row level security;
alter table public.game_ingredients       enable row level security;
alter table public.submissions            enable row level security;
alter table public.submission_ingredients enable row level security;

create policy "Ingredients are public"
  on public.ingredients for select
  to anon, authenticated
  using (true);

create policy "Ingredient aliases are public"
  on public.ingredient_aliases for select
  to anon, authenticated
  using (true);

create policy "Published games up to today are public"
  on public.daily_games for select
  to anon, authenticated
  using (status in ('published', 'completed') and game_date <= current_date);

create policy "Players read their own submissions"
  on public.submissions for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Players read their own submission ingredients"
  on public.submission_ingredients for select
  to authenticated
  using (
    exists (
      select 1 from public.submissions s
      where s.id = submission_id and s.user_id = (select auth.uid())
    )
  );
