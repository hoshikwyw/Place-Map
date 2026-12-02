-- Searches that found nothing.
--
-- What people look for and do not find is the best list there is of places
-- to add next. The website's search, the app's search, the website's chat
-- panel and the Telegram bot all record here when they come back empty.
--
-- One row per term, with counters, rather than one row per search: the table
-- stays the size of the vocabulary, not of the traffic, and it holds nothing
-- about who searched - no address, no location, no time beyond first and
-- last seen. A term not seen for 180 days is let go.
--
-- Safe to re-run.

create table if not exists search_misses (
  -- Lower-cased, trimmed, inner spaces collapsed: "Tea  Shop " and "tea shop"
  -- are one row. record_search_miss() does this, so callers need not agree.
  term text primary key check (char_length(term) between 1 and 100),
  -- From /v1/search: the website's and the app's search boxes.
  search_count integer not null default 0,
  -- From /v1/assistant: the website's chat panel and the Telegram bot.
  assistant_count integer not null default 0,
  total integer generated always as (search_count + assistant_count) stored,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  -- An editor dealt with it (added the place, or fixed a spelling). Missed
  -- again afterwards, it comes back with its counts started over.
  dismissed_at timestamptz,
  -- An editor never wants to see it (nonsense, spam). Still counted, never listed.
  ignored boolean not null default false
);

create index if not exists search_misses_open_idx
  on search_misses (total desc, last_at desc)
  where dismissed_at is null and not ignored;
create index if not exists search_misses_last_idx on search_misses (last_at);

-- Only the API's service role reads or writes this; nothing public.
alter table search_misses enable row level security;

create or replace function record_search_miss(miss_term text, miss_via text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t text := left(lower(regexp_replace(btrim(coalesce(miss_term, '')), '\s+', ' ', 'g')), 100);
  from_search integer := case when miss_via = 'search' then 1 else 0 end;
  from_assistant integer := case when miss_via = 'assistant' then 1 else 0 end;
begin
  if t = '' or from_search + from_assistant = 0 then
    return;
  end if;

  insert into search_misses as m (term, search_count, assistant_count)
  values (t, from_search, from_assistant)
  on conflict (term) do update set
    search_count = case when m.dismissed_at is null then m.search_count else 0 end + excluded.search_count,
    assistant_count = case when m.dismissed_at is null then m.assistant_count else 0 end + excluded.assistant_count,
    first_at = case when m.dismissed_at is null then m.first_at else now() end,
    last_at = now(),
    dismissed_at = null;

  delete from search_misses where last_at < now() - interval '180 days';
end;
$$;

do $$
begin
  revoke all on function record_search_miss(text, text) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function record_search_miss(text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function record_search_miss(text, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function record_search_miss(text, text) to service_role;
  end if;
end;
$$;
