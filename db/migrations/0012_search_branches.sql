-- Place Map - branch names are searchable
-- Run in Supabase Studio -> SQL Editor, or via psql $DATABASE_URL -f this file.
--
-- 0011 gave places a `branch` name ("Junction City", "စမ်းချောင်း"). Somebody
-- who knows a branch by where it is types that, and until now it matched
-- nothing: search_text (0002) was built before the column existed.
--
-- A generated column's expression cannot be altered in place, so the column is
-- dropped and added again with the branch in it. Postgres recomputes it for
-- every row as part of the add - nothing to backfill, and nothing reads the
-- column but the search filters, which work again the moment this commits.
-- Run after 0011, which adds `branch`.
--
-- The brand's own name is matched by the API instead (routes/search.ts): it
-- lives in another table, and a generated column can only read its own row.

-- One transaction: between the drop and the add, search has no column to
-- read. The SQL editor runs a pasted file as one transaction already; psql -f
-- does not, hence the explicit begin/commit.
begin;

alter table places drop column if exists search_text;

alter table places
  add column search_text text
  generated always as (
    jsonb_values_text(name)
    || ' ' || jsonb_values_text(coalesce(branch, '{}'::jsonb))
    || ' ' || jsonb_values_text(coalesce(description, '{}'::jsonb))
    || ' ' || coalesce(address, '')
  ) stored;

commit;

comment on column places.search_text is 'Every locale of name, branch and description, plus the address. Filtered with ILIKE by /v1/search, the assistant and the dashboard.';
