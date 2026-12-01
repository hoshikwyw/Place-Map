import type { Env } from '../types.js'

/**
 * Drops cached responses after a write. Two layers:
 *
 *  - KV, the API's own optional cache. A Worker's responses are not put in
 *    Cloudflare's edge cache automatically (and on Vercel the edge is told
 *    not to cache them - see vercel.ts), so KV is the one layer here that
 *    would otherwise keep serving a place the admin just edited.
 *  - The public website's data cache, through its /api/revalidate endpoint
 *    (SITE_REVALIDATE_URL). Without it the site kept serving its cached copy -
 *    and because that cache is stale-while-revalidate, the first visitor after
 *    the five minutes still got the old page, so on a quiet site a deleted
 *    place could be listed for as long as nobody happened to look.
 *
 * Browsers and the app may still hold a copy for up to the max-age on the
 * response (5 minutes for places and lists). That is a deliberate trade -
 * shortening it would push read traffic straight back onto the free tier.
 */

/** KV lists 1000 keys per call, so a purge of a small site is one round trip. */
async function purgePrefix(env: Env, prefix: string): Promise<number> {
  if (!env.CACHE) return 0

  let cursor: string | undefined
  let removed = 0

  do {
    const listing = await env.CACHE.list({ prefix, cursor, limit: 1000 })
    await Promise.all(listing.keys.map((key) => env.CACHE!.delete(key.name)))
    removed += listing.keys.length
    cursor = listing.list_complete ? undefined : listing.cursor
  } while (cursor)

  return removed
}

/**
 * Tells the website to drop its cached API responses. It caches everything
 * under one tag, so there is nothing finer to say than "refresh" - for a site
 * this size, refetching every page on its next visit costs a few requests.
 *
 * Never throws: like a KV failure, a missed refresh only means the site
 * catches up when its cache expires, and failing the write over it would be
 * worse. Bounded by a timeout so a slow or sleeping site cannot hold up the
 * dashboard's save.
 */
export async function refreshSite(env: Env): Promise<void> {
  if (!env.SITE_REVALIDATE_URL || !env.SITE_REVALIDATE_SECRET) return

  try {
    const response = await fetch(env.SITE_REVALIDATE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.SITE_REVALIDATE_SECRET}` },
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) console.error(`site refresh failed with ${response.status}`)
  } catch (error) {
    console.error('site refresh failed', error)
  }
}

async function purge(env: Env, prefixes: string[]): Promise<void> {
  await Promise.all([purgeKv(env, prefixes), refreshSite(env)])
}

async function purgeKv(env: Env, prefixes: string[]): Promise<void> {
  if (!env.CACHE) return

  try {
    const counts = await Promise.all(prefixes.map((prefix) => purgePrefix(env, prefix)))
    const total = counts.reduce((sum, n) => sum + n, 0)
    if (total > 0) console.log(`purged ${total} cache entries`)
  } catch (error) {
    // A stale cache entry expires on its own within minutes; failing the write
    // over it would be worse.
    console.error('cache purge failed', error)
  }
}

/**
 * Editing a category changes the category list *and* every list page rendered
 * under it, so both prefixes go.
 */
export function purgeCategories(env: Env): Promise<void> {
  // The all-places list embeds category names and hides places of hidden
  // categories, so it goes too - and so does every single place, because a
  // place carries its category's name and icon inside it. Without that last
  // prefix a rename shows up on the lists immediately and on the place page
  // minutes later, which reads as a bug to whoever renamed it.
  return purge(env, ['v1:categories:', 'v1:category:', 'v1:places:', 'v1:place:', 'v1:brand:'])
}

/**
 * Editing an amenity changes only the catalog: a place stores slugs, so no
 * place or list page embeds an amenity's name.
 */
export function purgeAmenities(env: Env): Promise<void> {
  return purge(env, ['v1:amenities:'])
}

/**
 * Editing a place invalidates its own entry under both the id and the slug it
 * is addressed by, plus every category page it might appear on. Which page that
 * is depends on sort order and pagination, so the whole prefix goes rather than
 * guessing.
 */
export function purgePlace(env: Env, id: number, slug?: string, options: { branch?: boolean } = {}): Promise<void> {
  // A branch appears inside its sisters' cached pages too (their "other
  // branches" list, and the count on every card), so editing one makes all of
  // them stale. Which places those are would take a query to find; the whole
  // place prefix is one purge, and a brand is rare enough for that to be fine.
  if (options.branch) return purge(env, ['v1:place:', 'v1:category:', 'v1:places:', 'v1:brand:'])

  const prefixes = [`v1:place:${id}:`, 'v1:category:', 'v1:places:']
  if (slug) prefixes.push(`v1:place:${slug}:`)
  return purge(env, prefixes)
}

/**
 * Editing a brand changes every one of its branches - their name line, logo
 * and, where a branch has none of its own, the description, website and links
 * shown for it - and every list those branches are on. Same reach as a
 * category, minus the category list itself.
 */
export function purgeBrands(env: Env): Promise<void> {
  return purge(env, ['v1:category:', 'v1:places:', 'v1:place:', 'v1:brand:'])
}

/**
 * A bulk change to places (PATCH /v1/places). The places may be anywhere and
 * on any brand, so it reaches as far as a branch edit does - but once for the
 * whole batch, not once per place.
 */
export function purgePlaces(env: Env): Promise<void> {
  return purge(env, ['v1:place:', 'v1:category:', 'v1:places:', 'v1:brand:'])
}

/**
 * An undo (POST /v1/activity/undo) may put back anything - a category, a
 * brand, a place and its photos - so every cached read goes, in one pass and
 * with one site refresh.
 */
export function purgeEverything(env: Env): Promise<void> {
  return purge(env, ['v1:categories:', 'v1:category:', 'v1:places:', 'v1:place:', 'v1:brand:', 'v1:amenities:'])
}
