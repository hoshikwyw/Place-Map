-- Place Map - brands and their branches
-- Run in Supabase Studio -> SQL Editor, or via psql $DATABASE_URL -f this file.
--
-- Some businesses have more than one location: a tea shop with three
-- branches, a chain with ten. Until now each branch was an unrelated place,
-- with the shared details typed in again for every one and nothing tying
-- them together.
--
-- A branch stays a full place - its own address, pin, hours, phone, photos,
-- price, amenities, category and reviews, because those genuinely differ by
-- location. What it gains is a pointer to a brand, which holds what is the
-- same everywhere: the name, a logo, a description, the website and the
-- social links. A branch that leaves its own description, website or links
-- empty shows the brand's (the API does that, not this file).
--
-- The same shape OpenStreetMap uses (brand=* plus branch=* on each outlet)
-- and schema.org (a LocalBusiness per branch, with a parentOrganization).
--
-- A place without a brand is exactly what it was. Nothing here changes an
-- existing row.

create table if not exists brands (
  id          bigserial primary key,
  slug        text not null unique,
  name        jsonb not null,          -- {"en": "Shwe Ba", "my": "ရွှေဘ"}
  description jsonb,
  -- Storage path of an uploaded logo, like categories.icon_image. The API
  -- prefixes the CDN on the way out.
  logo        text,
  website     text,
  links       jsonb not null default '[]'::jsonb,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table brands drop constraint if exists brands_links_is_array;
alter table brands add constraint brands_links_is_array
  check (jsonb_typeof(links) = 'array');

drop trigger if exists brands_set_updated_at on brands;
create trigger brands_set_updated_at
  before update on brands
  for each row execute function set_updated_at();

-- Same as every other table: the API reads with the service role, and the
-- anon key reads nothing.
alter table brands enable row level security;

-- Restrict, like a category: deleting a brand while branches still point at
-- it would silently take their shared description and links with it. Unlink
-- or move the branches first, or hide the brand instead.
alter table places add column if not exists brand_id bigint
  references brands(id) on delete restrict;

-- Which location this is, in every language: {"en": "Junction City"}. Null
-- for a place without a brand, and allowed to be null for a branch too.
alter table places add column if not exists branch jsonb;

-- A place page lists its sister branches; this finds them.
create index if not exists places_brand_idx
  on places (brand_id, is_active, sort_order)
  where brand_id is not null;

comment on table brands is 'A business with more than one location. Its branches are places with brand_id set.';
comment on column places.brand_id is 'The brand this place is a branch of; null for an independent place.';
comment on column places.branch is 'The branch''s own name, e.g. {"en": "Junction City"}; null when there is none.';
