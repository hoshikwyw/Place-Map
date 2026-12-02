-- When an editor last confirmed a place is right.
--
-- Not updated_at: that moves on any write at all - hiding it, a review
-- changing its rating, a bulk move to another category - none of which means
-- anybody looked at the phone number. checked_at moves only when an editor
-- has: the place is created, saved from its own form, or marked "Still
-- correct" (singly or in bulk). The dashboard lists the places not checked
-- for six months, oldest first.
--
-- Safe to re-run.

-- The activity log would otherwise record a change per place for the backfill
-- below, and one for every "Still correct" afterwards: it is put back at the
-- end ignoring checked_at, as it already ignores updated_at.
drop trigger if exists places_activity on places;

alter table places add column if not exists checked_at timestamptz;

-- A start: the last time each place was written, which is the best guess
-- there is. updated_at's own trigger is held off so the backfill does not
-- make every place look edited today.
alter table places disable trigger places_set_updated_at;
update places set checked_at = coalesce(updated_at, created_at, now()) where checked_at is null;
alter table places enable trigger places_set_updated_at;

alter table places alter column checked_at set default now();
alter table places alter column checked_at set not null;

create index if not exists places_checked_idx on places (checked_at);

create trigger places_activity
  after insert or update or delete on places
  for each row execute function record_activity('updated_at', 'search_text', 'rating', 'rating_count', 'checked_at');
