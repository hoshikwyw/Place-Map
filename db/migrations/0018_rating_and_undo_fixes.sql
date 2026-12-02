-- Two fixes to functions from earlier migrations. No table changes.
--
-- Safe to re-run.

-- ------------------------------------------------- ratings typed by hand
-- 0010 promised that a rating typed in the dashboard stays until the first
-- review is approved. It did not: the trigger recomputed on every review, and
-- one still waiting for approval recomputed the rating from no reviews at all
-- - to nothing. Now only a review that is, or was, published moves it.
create or replace function refresh_place_rating() returns trigger as $$
declare
  target bigint := coalesce(new.place_id, old.place_id);
begin
  if not (
    (tg_op <> 'DELETE' and coalesce(new.is_published, false))
    or (tg_op <> 'INSERT' and coalesce(old.is_published, false))
  ) then
    return null;
  end if;

  update places p
     set rating = sub.average,
         rating_count = sub.total
    from (
      select round(avg(rating)::numeric, 1) as average, count(*) as total
        from reviews
       where place_id = target and is_published
    ) as sub
   where p.id = target;

  return null;
end;
$$ language plpgsql;

comment on function refresh_place_rating() is
  'Recomputes places.rating from the published reviews, when a published one is added, changed, hidden or removed.';

-- ------------------------------------------------- undoing repeated changes
-- 0014's undo_activity refused an entry that changed the same row twice - a
-- photo moved up, and up again - because the first step of the undo looked
-- like a newer change to the second. Who may call it is as 0014 set it:
-- replacing a function keeps its grants.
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
  entry bigint;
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

  select max(x) into entry from unnest(entry_ids) x;
  if exists (select 1 from activity where undo_of = entry) then
    raise exception 'That change has already been undone' using errcode = 'PM409';
  end if;

  -- Every row this undo writes is stamped as reversing this entry.
  perform set_config('place_map.undo_of', entry::text, true);

  for e in
    select * from activity
     where id = any (entry_ids)
     order by
       -- Deleted rows come back first (parents first), then old values are
       -- set (a suggestion can point at its place again only once the place
       -- is back), then inserted rows go (children first).
       case op when 'delete' then 0 when 'update' then 1 else 2 end,
       case when op = 'insert' then -array_position(tables, table_name) else array_position(tables, table_name) end,
       -- Newest change first: one entry can change the same photo twice (moved
       -- up, and up again), and the oldest value is the one to end on.
       case when op = 'update' then -id else id end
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
       -- Nor what this undo itself has just written to the same row.
       and a.undo_of is distinct from entry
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
