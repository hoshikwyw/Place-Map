-- Place Map - an activity log: what changed, when, and what it was before
-- Run in Supabase Studio -> SQL Editor, or via psql $DATABASE_URL -f this file.
--
-- Until now an edit left no trace. A wrong bulk "Hide", a phone number typed
-- over, a place deleted from the wrong tab - the only way back was the nightly
-- dump, and the only way to notice was a visitor complaining.
--
-- Every change to what editors manage now writes one row here: the table, the
-- row, insert/update/delete, and the values. For an update, only the columns
-- that actually changed, before and after - which is what "what did I just do"
-- and "what was it before" both need. For a delete, the whole row as it was, so
-- nothing deleted is gone without a record of it.
--
-- Triggers rather than the API writing the log, so nothing can forget to:
-- a new endpoint, a bulk statement, a cascade (deleting a place takes its
-- photos and reviews with it, and those are recorded too), a fix made by hand
-- in the SQL editor. All rows of one statement share `at` - now() is the
-- transaction's start - which is how the dashboard shows "Hid 5 places" as one
-- line instead of five.
--
-- Not recorded, because no editor did them:
--   - a visitor sending a review or a suggestion (inserts on those two tables)
--   - a place's rating moving because a review was published (the review's
--     own row says that)
--   - updated_at and search_text, which change with every edit by themselves
--   - the bot caching a photo's Telegram file id
-- An update that changes nothing but those is not recorded at all.
--
-- One editor, one password (admin/src/lib/auth.ts), so there is no "who".

create table if not exists activity (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  table_name  text not null,
  row_id      bigint not null,
  op          text not null check (op in ('insert', 'update', 'delete')),
  -- The place this is about: the place itself, or the place a photo, review
  -- or suggestion belongs to. What a place's own history is filtered on.
  -- Deliberately not a foreign key: the history must outlive the place.
  place_id    bigint,
  -- The row's name when it happened, so a deleted or renamed thing can still
  -- be named. jsonb, as the names are: {"en": "...", "my": "..."}.
  name        jsonb,
  -- update: the changed columns' old values; delete: the whole row.
  before      jsonb,
  -- update: the changed columns' new values; insert: the whole row.
  after       jsonb
);

-- Newest first, by id: ids are handed out in commit order closely enough, and
-- they make a stable cursor for "older" paging where timestamps can tie.
create index if not exists activity_place_idx
  on activity (place_id, id desc)
  where place_id is not null;

create index if not exists activity_table_idx
  on activity (table_name, id desc);

-- Same as every other table: the API reads with the service role, and the
-- anon key reads nothing.
alter table activity enable row level security;

-- Trigger arguments are the columns to ignore on an update.
create or replace function record_activity() returns trigger
language plpgsql
-- Writes to activity whoever caused the change, so the log cannot be skipped
-- by a role that may edit places but not the log. search_path pinned, as
-- every security definer function needs.
security definer
set search_path = public
as $$
declare
  old_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  new_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  this_row jsonb := coalesce(new_row, old_row);
  was jsonb := '{}'::jsonb;
  now_is jsonb := '{}'::jsonb;
  col text;
begin
  if tg_op = 'UPDATE' then
    for col in select jsonb_object_keys(new_row) loop
      continue when col = any (tg_argv);
      if (old_row -> col) is distinct from (new_row -> col) then
        was := was || jsonb_build_object(col, old_row -> col);
        now_is := now_is || jsonb_build_object(col, new_row -> col);
      end if;
    end loop;
    -- Nothing an editor would call a change.
    if now_is = '{}'::jsonb then
      return null;
    end if;
  end if;

  insert into activity (table_name, row_id, op, place_id, name, before, after)
  values (
    tg_table_name,
    (this_row ->> 'id')::bigint,
    lower(tg_op),
    -- The old place_id when the new one is gone: a suggestion whose place
    -- was deleted (on delete set null) still belongs to that place's history.
    case when tg_table_name = 'places' then (this_row ->> 'id')::bigint
         else coalesce((new_row ->> 'place_id')::bigint, (old_row ->> 'place_id')::bigint) end,
    this_row -> 'name',
    case tg_op when 'UPDATE' then was when 'DELETE' then old_row end,
    case tg_op when 'UPDATE' then now_is when 'INSERT' then new_row end
  );
  return null;
end;
$$;

-- search_text is generated from name, branch, description and address, so it
-- changes exactly when they do - recording it too would repeat them.
drop trigger if exists places_activity on places;
create trigger places_activity
  after insert or update or delete on places
  for each row execute function record_activity('updated_at', 'search_text', 'rating', 'rating_count');

drop trigger if exists brands_activity on brands;
create trigger brands_activity
  after insert or update or delete on brands
  for each row execute function record_activity('updated_at');

drop trigger if exists categories_activity on categories;
create trigger categories_activity
  after insert or update or delete on categories
  for each row execute function record_activity();

drop trigger if exists amenities_activity on amenities;
create trigger amenities_activity
  after insert or update or delete on amenities
  for each row execute function record_activity();

drop trigger if exists place_images_activity on place_images;
create trigger place_images_activity
  after insert or update or delete on place_images
  for each row execute function record_activity('telegram_file_id');

-- No insert: a visitor sending one is not an editor's change. Publishing,
-- hiding, marking and deleting are.
drop trigger if exists reviews_activity on reviews;
create trigger reviews_activity
  after update or delete on reviews
  for each row execute function record_activity();

drop trigger if exists suggestions_activity on suggestions;
create trigger suggestions_activity
  after update or delete on suggestions
  for each row execute function record_activity();

comment on table activity is 'Every editor change: one row per changed row, written by record_activity() triggers. Rows of one statement share `at`.';
