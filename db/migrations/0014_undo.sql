-- Place Map - undo: put back what one logged write changed
-- Run in Supabase Studio -> SQL Editor, or via psql $DATABASE_URL -f this file.
-- Run after 0013, which makes the activity log this reads.
--
-- The log (0013) keeps every changed column's old value and every deleted
-- row whole, so reversing a write needs nothing the database does not have:
--   an update   -> set the changed columns back
--   a delete    -> insert the row again, with its old id
--   an insert   -> delete the row
--
-- One function, one transaction: undoing "deleted a place with its 2 photos
-- and 1 review" puts back all four rows or none. The API cannot do that over
-- separate requests.
--
-- It refuses rather than overwrite: if any row was changed again after the
-- write being undone (a later row of the log names it), setting the old
-- values back would silently throw that later change away. Undo the later
-- one first, or edit by hand.
--
-- An undo is a write like any other, so the triggers record it - with
-- undo_of pointing at what it reversed. That is how the dashboard knows an
-- entry is already undone, and why undoing an undo (a redo) just works.

alter table activity add column if not exists undo_of bigint;

create index if not exists activity_undo_of_idx
  on activity (undo_of)
  where undo_of is not null;

comment on column activity.undo_of is 'Set on rows written by undo_activity(): the newest id of the entry it reversed.';

-- 0013's trigger, now also stamping undo_of while an undo runs. Everything
-- else is unchanged.
create or replace function record_activity() returns trigger
language plpgsql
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
    if now_is = '{}'::jsonb then
      return null;
    end if;
  end if;

  insert into activity (table_name, row_id, op, place_id, name, before, after, undo_of)
  values (
    tg_table_name,
    (this_row ->> 'id')::bigint,
    lower(tg_op),
    case when tg_table_name = 'places' then (this_row ->> 'id')::bigint
         else coalesce((new_row ->> 'place_id')::bigint, (old_row ->> 'place_id')::bigint) end,
    this_row -> 'name',
    case tg_op when 'UPDATE' then was when 'DELETE' then old_row end,
    case tg_op when 'UPDATE' then now_is when 'INSERT' then new_row end,
    -- Set (transaction-locally) by undo_activity below; empty otherwise.
    nullif(current_setting('place_map.undo_of', true), '')::bigint
  );
  return null;
end;
$$;

create or replace function undo_activity(entry_ids bigint[]) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Parents before children: a photo cannot come back before its place.
  tables constant text[] := array['brands', 'categories', 'amenities', 'places', 'place_images', 'reviews', 'suggestions'];
  e activity;
  later bigint;
  cols text;
  found_count integer;
  done integer := 0;
begin
  if entry_ids is null or cardinality(entry_ids) = 0 then
    raise exception 'Nothing to undo' using errcode = 'PM400';
  end if;

  select count(*) into found_count from activity where id = any (entry_ids);
  if found_count <> cardinality(entry_ids) then
    raise exception 'That change is no longer in the log' using errcode = 'PM404';
  end if;

  if exists (select 1 from activity where undo_of = (select max(x) from unnest(entry_ids) x)) then
    raise exception 'That change has already been undone' using errcode = 'PM409';
  end if;

  -- Every row this undo writes is stamped as reversing this entry.
  perform set_config('place_map.undo_of', (select max(x) from unnest(entry_ids) x)::text, true);

  for e in
    select * from activity
     where id = any (entry_ids)
     order by
       -- Deleted rows come back first (parents first), then old values are
       -- set (a suggestion can point at its place again only once the place
       -- is back), then inserted rows go (children first).
       case op when 'delete' then 0 when 'update' then 1 else 2 end,
       case when op = 'insert' then -array_position(tables, table_name) else array_position(tables, table_name) end,
       id
  loop
    if not (e.table_name = any (tables)) then
      raise exception 'Cannot undo a change to %', e.table_name using errcode = 'PM400';
    end if;

    -- Changed again since? Then putting the old values back would undo that
    -- later change too, without anyone asking for it.
    select a.id into later
      from activity a
     where a.table_name = e.table_name
       and a.row_id = e.row_id
       and a.id > e.id
       and not (a.id = any (entry_ids))
     limit 1;
    if later is not null then
      raise exception 'It was changed again afterwards - undo the newer change first'
        using errcode = 'PM409';
    end if;

    if e.op = 'update' then
      select string_agg(format('%I = r.%I', key, key), ', ') into cols
        from jsonb_object_keys(e.before) key;
      execute format('update %I t set %s from jsonb_populate_record(null::%I, $1) r where t.id = $2',
                     e.table_name, cols, e.table_name)
        using e.before, e.row_id;
      get diagnostics found_count = row_count;
      if found_count = 0 then
        raise exception 'It has been deleted since' using errcode = 'PM409';
      end if;

    elsif e.op = 'delete' then
      -- Only the columns the old row had, minus generated ones (search_text):
      -- anything added to the table since takes its default.
      select string_agg(format('%I', a.attname), ', ') into cols
        from pg_attribute a
       where a.attrelid = e.table_name::regclass
         and a.attnum > 0
         and not a.attisdropped
         and a.attgenerated = ''
         and e.before ? a.attname;
      execute format('insert into %I (%s) select %s from jsonb_populate_record(null::%I, $1)',
                     e.table_name, cols, cols, e.table_name)
        using e.before;

    else -- insert
      execute format('delete from %I where id = $1', e.table_name) using e.row_id;
      get diagnostics found_count = row_count;
      if found_count = 0 then
        raise exception 'It has been deleted since' using errcode = 'PM409';
      end if;
    end if;

    done := done + 1;
  end loop;

  return done;
end;
$$;

-- Supabase lets anyone holding the public anon key call functions in public
-- through the API. This one writes, so only the server's service role may.
revoke execute on function undo_activity(bigint[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function undo_activity(bigint[]) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function undo_activity(bigint[]) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function undo_activity(bigint[]) to service_role;
  end if;
end;
$$;
