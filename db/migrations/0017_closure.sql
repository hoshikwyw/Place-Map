-- Closed for now: a place that is shut for a while but stays listed.
--
--   {"reopens_on": "2027-04-18", "note": {"en": "Closed for Thingyan"}}
--
-- Null - every place, today - means not closed. `reopens_on` is the first day
-- it is open again; null means not known yet. Both halves are optional.
--
-- Nothing clears this on the day: whoever reads it compares the date, so a
-- place reopens by itself without a job to run or to fail. One jsonb column
-- rather than two, so closing is one change in the activity log and one undo.
--
-- Safe to re-run.

alter table places add column if not exists closure jsonb;

comment on column places.closure is
  'Closed for now: {"reopens_on": "YYYY-MM-DD" | null, "note": {locale: text} | null}. Null: not closed. Over once reopens_on has come.';

-- The dates are compared as text, so one in any other shape would sort wrongly
-- and leave a place shut for good.
alter table places drop constraint if exists places_closure_shape;
alter table places add constraint places_closure_shape check (
  closure is null
  or (
    jsonb_typeof(closure) = 'object'
    and coalesce(closure ->> 'reopens_on', '2000-01-01') ~ '^\d{4}-\d{2}-\d{2}$'
  )
);

-- PostgREST caches the columns it knows; tell it now rather than when it
-- next happens to look.
notify pgrst, 'reload schema';
