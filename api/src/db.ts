import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Env } from './types.js'

/**
 * Workers cannot hold a TCP connection pool between requests, so this talks to
 * Postgres over PostgREST (HTTP) rather than the wire protocol.
 *
 * The service_role key bypasses RLS. That is deliberate: RLS is enabled with no
 * policies, so the anon key reads nothing and every read is forced through this
 * API. The service_role key must never leave the Worker.
 *
 * A client is created per request - Workers isolate requests, and reusing one
 * across them risks leaking state between callers.
 */
export function db(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'X-Client-Info': 'place-map-api' } },
  })
}

/** Columns needed to build a Category response. */
export const AMENITY_COLUMNS = 'id, slug, name, icon, icon_image'

export const CATEGORY_COLUMNS = 'id, slug, name, icon, icon_image'

/**
 * A place's brand, if it has one. The shared fields come along because a
 * branch that leaves its own description, website or links empty shows these.
 */
export const BRAND_COLUMNS = 'id, slug, name, description, logo, website, links, is_active'

/**
 * Columns needed to build a Place response, with its category, brand and
 * images. The brand is a plain (left) join, unlike the category: most places
 * have no brand, and an inner join would drop every one of them.
 *
 * `*` for the place's own columns, not a list: naming a column the database
 * does not have yet fails the whole query, so an API deployed minutes before
 * its migration would take every public page down. This way a new field is
 * simply absent until then. Nothing extra reaches a reader - lib/serialize.ts
 * picks what is sent.
 */
export const PLACE_COLUMNS = `
  *,
  category:categories!inner ( ${CATEGORY_COLUMNS} ),
  brand:brands ( ${BRAND_COLUMNS} ),
  images:place_images ( storage_path, width, height, sort_order )
`

/**
 * Just enough of a place to ask "may a reader reach it?": its id, with the
 * category inner-joined so `livePlace` can filter on it.
 */
const LIVE_PLACE_COLUMNS = 'id, category:categories!inner ( is_active )'

/**
 * The places a reader may reach - active, in an active category. The same two
 * conditions every public list applies; a lookup of one place by id or slug
 * has to apply them too, or hiding a category hides its places from the lists
 * while every direct link, photo, review and bot button still opens them.
 *
 * Pass the select list when it is not just the id; it must inner-join the
 * category as `category` (PLACE_COLUMNS does).
 */
export function livePlaces(env: Env, columns: string = LIVE_PLACE_COLUMNS) {
  // The row type is spelled out: a select list passed as a variable is
  // beyond what supabase-js can infer from.
  return db(env)
    .from('places')
    .select<string, { id: number } & Record<string, unknown>>(columns).eq('is_active', true).eq('category.is_active', true)
}
