import { Hono, type Context } from 'hono'
import type { z } from 'zod'
import {
  CreateAmenitySchema,
  CreateBrandSchema,
  CreateCategorySchema,
  CreatePlaceImageSchema,
  CreatePlaceSchema,
  ReorderImagesSchema,
  UpdateAmenitySchema,
  UpdateBrandSchema,
  UpdateCategorySchema,
  UpdatePlaceSchema,
  BULK_PLACES_MAX,
  BulkUpdatePlacesSchema,
  BulkUpdateReviewsSchema,
  BulkUpdateSuggestionsSchema,
  InboxIdsSchema,
  SUGGESTION_STATUSES,
  UpdateReviewSchema,
  UpdateSuggestionSchema,
} from '@place-map/shared'
import { ACTIVITY_PAGE_MAX, ACTIVITY_TABLES, UndoActivitySchema } from '@place-map/shared'
import { DismissSearchMissesSchema, SEARCH_MISSES_MAX, type SearchMiss, type SearchMissList } from '@place-map/shared'
import { SIMILAR_MAX, type SimilarPlace } from '@place-map/shared'
import { inList } from '../lib/like.js'
import { chunks, completeWrites, undoneAmong } from '../lib/activity.js'
import { findSimilar, type Candidate, type Probe } from '../lib/similar.js'
import type { ActivityPage, ActivityRow, ActivityTable, SuggestionStatus } from '@place-map/shared'
import { db } from '../db.js'
import { requireApiKey } from '../lib/auth.js'
import { badRequest, fromPostgres, notFound } from '../lib/errors.js'
import { fetchPage } from '../lib/page.js'
import {
  GAP_EMBED,
  applyGapFilters,
  languages,
  parseGap,
  parseStatus,
  type PlaceGap,
  type PlaceStatus,
} from '../lib/place-gaps.js'
import { purgeAmenities, purgeBrands, purgeCategories, purgeEverything, purgePlace, purgePlaces } from '../lib/purge.js'
import { CACHE_CONTROL } from '../lib/response.js'
import type { AppBindings, Env } from '../types.js'

/**
 * The admin API: every write, plus the reads that only an editor may see.
 *
 * Every route in this file is behind `requireApiKey`, applied to the whole
 * sub-app below rather than route by route - so a new endpoint added here is
 * protected by default, and forgetting the guard is not possible.
 *
 * Everything here returns the **raw database row**, jsonb and all, unlike the
 * public API which flattens `name` to one language and hides inactive rows. An
 * editor needs every translation at once and needs to see what is unpublished;
 * a reader needs exactly one language and only what is live.
 */
export const writes = new Hono<AppBindings>()

writes.use('*', async (c, next) => {
  // This sub-app is mounted on all of /v1, so a GET that no public read route
  // matched falls through to here too. That is an unknown path, not an admin
  // request - answering 401 would claim it exists and needs a key. Let it
  // reach the 404. Every admin GET lives under /v1/admin/, and every write is
  // POST, PATCH or DELETE, so all of those still pass through the guard.
  const isRead = c.req.method === 'GET' || c.req.method === 'HEAD'
  if (isRead && !c.req.path.startsWith('/v1/admin/')) return next()
  return requireApiKey(c, next)
})

// ------------------------------------------------------------------- helpers

async function parseBody<T extends z.ZodType>(
  c: { req: { json: () => Promise<unknown> } },
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw badRequest('Body must be valid JSON')
  }

  const result = schema.safeParse(raw)
  if (!result.success) {
    const issue = result.error.issues[0]
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    throw badRequest(`${where}${issue?.message ?? 'Invalid body'}`)
  }
  return result.data
}

function parseId(value: string | undefined): number {
  const id = Number(value)
  // isSafeInteger, not isInteger: "99999999999999999999" is an integer to
  // Number() but rounds, and Postgres then rejects it as out of range for
  // bigint - a 500 for what is really bad input.
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('id must be a positive integer')
  return id
}


/** Writes must never be cached, by anyone, anywhere. */
function noStore(c: { header: (name: string, value: string) => void }) {
  c.header('Cache-Control', CACHE_CONTROL.none)
}

// --------------------------------------------------------------- admin reads
// Namespaced under /admin so they cannot shadow the public GET routes, which
// are mounted on the same /v1 prefix.

writes.get('/admin/categories', async (c) => {
  const { data, error } = await db(c.env)
    .from('categories')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })

  if (error) throw fromPostgres(error, 'list categories')
  noStore(c)
  return c.json({ data: data ?? [] })
})

writes.get('/admin/amenities', async (c) => {
  const { data, error } = await db(c.env)
    .from('amenities')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })

  if (error) throw fromPostgres(error, 'list amenities')
  noStore(c)
  return c.json({ data: data ?? [] })
})

/**
 * Every brand, hidden ones included, each with how many places point at it -
 * live or not, since an editor needs to know a brand is still in use before
 * trying to delete it.
 */
writes.get('/admin/brands', async (c) => {
  const supabase = db(c.env)
  const [brands, branches] = await Promise.all([
    supabase.from('brands').select('*').order('slug', { ascending: true }),
    supabase.from('places').select('brand_id').not('brand_id', 'is', null),
  ])

  if (brands.error) throw fromPostgres(brands.error, 'list brands')
  if (branches.error) throw fromPostgres(branches.error, 'count branches')

  const counts = new Map<number, number>()
  for (const row of branches.data ?? []) {
    const id = Number(row.brand_id)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }

  noStore(c)
  return c.json({
    data: (brands.data ?? []).map((brand) => ({ ...brand, branch_count: counts.get(Number(brand.id)) ?? 0 })),
  })
})

/**
 * An inbox row with the place it is about: name, branch and photos - enough
 * for the dashboard to name it and show its picture. A left join: a
 * suggestion for a missing place has none, and a deleted place leaves null.
 */
const INBOX_COLUMNS = '*, place:places ( id, slug, name, branch, images:place_images ( storage_path, sort_order ) )'

/**
 * The ids of a bulk delete, from `?ids=1,2,3`. A query string rather than a
 * body: a body on DELETE is allowed but not reliably passed on by proxies.
 */
function idsFromQuery(raw: string | undefined): number[] {
  const parsed = InboxIdsSchema.safeParse(
    (raw ?? '')
      .split(',')
      .filter(Boolean)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : NaN)),
  )
  if (!parsed.success) throw badRequest(`ids: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
  return parsed.data
}

writes.get('/admin/suggestions', async (c) => {
  // The dashboard asks for one status at a time, which is also how it opens on
  // the unread ones. Ordering by the status column instead would sort it
  // alphabetically - 'done', 'ignored', 'new' - and bury exactly the rows
  // somebody came to read.
  const status = c.req.query('status')
  if (status !== undefined && !SUGGESTION_STATUSES.includes(status as SuggestionStatus)) {
    throw badRequest(`status must be one of: ${SUGGESTION_STATUSES.join(', ')}`)
  }

  let query = db(c.env).from('suggestions').select(INBOX_COLUMNS)
  if (status) query = query.eq('status', status)

  // Newest first, capped. No paging: a queue long enough to need a second page
  // needs an afternoon, not a pagination control.
  const { data, error } = await query.order('created_at', { ascending: false }).limit(200)

  if (error) throw fromPostgres(error, 'list suggestions')
  noStore(c)
  return c.json({ data: data ?? [] })
})

// PATCH /v1/suggestions - one status for several. Nothing public reads
// suggestions, so there is nothing to purge.
writes.patch('/suggestions', async (c) => {
  const { ids, status } = await parseBody(c, BulkUpdateSuggestionsSchema)
  const { data, error } = await db(c.env).from('suggestions').update({ status }).in('id', ids).select('id')
  if (error) throw fromPostgres(error, 'update suggestions')
  noStore(c)
  return c.json({ data: { updated: (data ?? []).map((row) => Number(row.id)) } })
})

// DELETE /v1/suggestions?ids=1,2,3
writes.delete('/suggestions', async (c) => {
  const ids = idsFromQuery(c.req.query('ids'))
  const { data, error } = await db(c.env).from('suggestions').delete().in('id', ids).select('id')
  if (error) throw fromPostgres(error, 'delete suggestions')
  noStore(c)
  return c.json({ data: { deleted: (data ?? []).map((row) => Number(row.id)) } })
})

writes.patch('/suggestions/:id', async (c) => {
  const id = parseId(c.req.param('id'))
  const body = await parseBody(c, UpdateSuggestionSchema)

  const { data, error } = await db(c.env)
    .from('suggestions')
    .update(body)
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw fromPostgres(error, 'update suggestion')
  if (!data) throw notFound(`Suggestion ${id} not found`)

  noStore(c)
  return c.json({ data })
})

writes.delete('/suggestions/:id', async (c) => {
  const id = parseId(c.req.param('id'))

  const { data, error } = await db(c.env)
    .from('suggestions')
    .delete()
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw fromPostgres(error, 'delete suggestion')
  if (!data) throw notFound(`Suggestion ${id} not found`)

  noStore(c)
  return c.json({ data })
})

/**
 * Drops every cached copy of the place a review belongs to.
 *
 * Publishing or hiding one moves `places.rating` - the trigger has already
 * done that by the time this runs - so the place itself is stale, not only its
 * reviews list. The slug is looked up because a review carries only an id, and
 * the website addresses places by slug: purging the id alone would fix the bot
 * and leave the website showing yesterday's average.
 */
async function purgeReviewed(
  c: { env: Env },
  review: { place_id: number },
): Promise<void> {
  const { data } = await db(c.env)
    .from('places')
    .select('slug, brand_id')
    .eq('id', review.place_id)
    .maybeSingle()

  // A branch's rating shows on its sisters' pages too, in their branch lists.
  await purgePlace(c.env, review.place_id, data?.slug, { branch: data?.brand_id != null })
}

// ---------------------------------------------------------------- reviews
//
// Nothing a visitor writes is visible until one of these runs. The only thing
// an editor decides is whether it is published: a review is what somebody
// wrote, and an editor who could rewrite it would be publishing their own
// opinion under a visitor's name.

writes.get('/admin/reviews', async (c) => {
  const published = c.req.query('published')
  if (published !== undefined && published !== 'true' && published !== 'false') {
    throw badRequest('published must be true or false')
  }

  let query = db(c.env).from('reviews').select(INBOX_COLUMNS)
  if (published !== undefined) query = query.eq('is_published', published === 'true')

  // Newest first, capped. A queue long enough to need a second page needs an
  // afternoon, not a pagination control - the same reasoning as suggestions.
  const { data, error } = await query.order('created_at', { ascending: false }).limit(200)

  if (error) throw fromPostgres(error, 'list reviews')
  noStore(c)
  return c.json({ data: data ?? [] })
})

// PATCH /v1/reviews - publish or hide several. Each one moves its place's
// rating (the trigger runs per row), so the places are stale: one purge for
// the batch, the same reach as a bulk place change.
writes.patch('/reviews', async (c) => {
  const { ids, is_published } = await parseBody(c, BulkUpdateReviewsSchema)
  const { data, error } = await db(c.env).from('reviews').update({ is_published }).in('id', ids).select('id')
  if (error) throw fromPostgres(error, 'update reviews')
  const updated = (data ?? []).map((row) => Number(row.id))
  if (updated.length > 0) await purgePlaces(c.env)
  noStore(c)
  return c.json({ data: { updated } })
})

// DELETE /v1/reviews?ids=1,2,3 - clearing out spam, mostly.
writes.delete('/reviews', async (c) => {
  const ids = idsFromQuery(c.req.query('ids'))
  const { data, error } = await db(c.env).from('reviews').delete().in('id', ids).select('id')
  if (error) throw fromPostgres(error, 'delete reviews')
  const deleted = (data ?? []).map((row) => Number(row.id))
  if (deleted.length > 0) await purgePlaces(c.env)
  noStore(c)
  return c.json({ data: { deleted } })
})

writes.patch('/reviews/:id', async (c) => {
  const id = parseId(c.req.param('id'))
  const body = await parseBody(c, UpdateReviewSchema)

  const { data, error } = await db(c.env)
    .from('reviews')
    .update(body)
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw fromPostgres(error, 'update review')
  if (!data) throw notFound(`Review ${id} not found`)

  // Publishing or hiding a review moves the place's rating - the database
  // trigger has already done it by now - so every cached copy of that place is
  // wrong, including its own reviews list.
  await purgeReviewed(c, data)

  noStore(c)
  return c.json({ data })
})

writes.delete('/reviews/:id', async (c) => {
  const id = parseId(c.req.param('id'))

  const { data, error } = await db(c.env)
    .from('reviews')
    .delete()
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw fromPostgres(error, 'delete review')
  if (!data) throw notFound(`Review ${id} not found`)

  await purgeReviewed(c, data)

  noStore(c)
  return c.json({ data })
})

/**
 * The dashboard list's filters and order, on any select - so the list and
 * "select all matching" cannot disagree about which places match.
 */
function adminPlaces(c: Context<AppBindings>) {
  const categoryId = c.req.query('category_id')
  const brandId = c.req.query('brand_id')
  const search = c.req.query('q')?.trim()
  // Hidden or live, and what is still missing - the overview's links land here.
  const status = parseStatus(c.req.query('status'))
  const gap = parseGap(c.env, c.req.query('missing'))

  const supabase = db(c.env)
  return (columns: string, start: number, end: number) => {
    let query = supabase.from('places').select(columns, { count: 'exact' })
    query = applyGapFilters(c.env, query, status, gap)
    if (categoryId) query = query.eq('category_id', Number(categoryId))
    if (brandId) query = query.eq('brand_id', Number(brandId))
    // Same generated column the public search uses, so the admin list and the
    // public results agree about what a query matches.
    if (search) query = query.ilike('search_text', `%${search.replace(/[%_,()*\\]/g, '')}%`)
    // The ones to check: longest unchecked first, the order to work through them.
    if (gap === 'stale') query = query.order('checked_at', { ascending: true })
    return query.order('sort_order', { ascending: true }).order('id', { ascending: true }).range(start, end)
  }
}

// GET /v1/admin/places/ids - the same filters, every page at once, ids only:
// what "Select all 240 matching" ticks. As many as one bulk change takes.
writes.get('/admin/places/ids', async (c) => {
  // GAP_EMBED because "no photo" filters on the joined photos.
  const { data, error } = await adminPlaces(c)(`id, ${GAP_EMBED}`, 0, BULK_PLACES_MAX - 1)
  if (error) throw fromPostgres(error, 'list place ids')
  noStore(c)
  return c.json({ data: ((data ?? []) as unknown as { id: number }[]).map((row) => Number(row.id)) })
})

writes.get('/admin/places', async (c) => {
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 50)))
  const build = adminPlaces(c)

  const from = (page - 1) * limit
  // The photos come along so the dashboard list can show a thumbnail; it takes
  // the first by sort_order, the same one the public card uses.
  const { data, error, count } = await fetchPage((start, end) => build(`*, ${GAP_EMBED}`, start, end), from, from + limit - 1)

  if (error) throw fromPostgres(error, 'list places')

  const total = count ?? 0
  noStore(c)
  return c.json({
    data: data ?? [],
    meta: { page, limit, total, has_more: from + limit < total },
  })
})

// GET /v1/admin/stats - the dashboard's overview.
//
// Counts only (head requests), so this costs the same at ten thousand places
// as at ten. Every number uses the same filters as the list it links to
// (lib/place-gaps.ts), so clicking "2 without a photo" shows exactly two.
writes.get('/admin/stats', async (c) => {
  const supabase = db(c.env)

  const count = async (build: () => PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
    const { count, error } = await build()
    if (error) throw fromPostgres(error, 'count')
    return count ?? 0
  }
  const places = (status?: PlaceStatus, gap?: PlaceGap, categoryId?: number) =>
    count(() => {
      let query = supabase.from('places').select(gap === 'photo' ? `id, ${GAP_EMBED}` : 'id', { count: 'exact', head: true })
      query = applyGapFilters(c.env, query, status, gap)
      return categoryId === undefined ? query : query.eq('category_id', categoryId)
    })

  const { data: categories, error } = await supabase
    .from('categories')
    .select('id, slug, name, icon, is_active')
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })
  if (error) throw fromPostgres(error, 'list categories')

  const langs = languages(c.env)
  const [total, hidden, noPhoto, noMap, noHours, noPhone, noAddress, stale, names, perCategory, hiddenPerCategory, brands, reviewsWaiting, suggestionsNew] =
    await Promise.all([
      places(),
      places('hidden'),
      places(undefined, 'photo'),
      places(undefined, 'map'),
      places(undefined, 'hours'),
      places(undefined, 'phone'),
      places(undefined, 'address'),
      // Needs checked_at (0016_checked_at.sql): until it has run, null - and the
      // dashboard leaves the tile out - rather than no overview at all.
      places('live', 'stale').catch(() => null),
      Promise.all(langs.map((lang) => places(undefined, `name:${lang}`))),
      Promise.all((categories ?? []).map((category) => places(undefined, undefined, Number(category.id)))),
      Promise.all((categories ?? []).map((category) => places('hidden', undefined, Number(category.id)))),
      count(() => supabase.from('brands').select('id', { count: 'exact', head: true })),
      count(() => supabase.from('reviews').select('id', { count: 'exact', head: true }).eq('is_published', false)),
      count(() => supabase.from('suggestions').select('id', { count: 'exact', head: true }).eq('status', 'new')),
    ])

  noStore(c)
  return c.json({
    data: {
      places: { total, live: total - hidden, hidden },
      missing: {
        photo: noPhoto,
        map: noMap,
        hours: noHours,
        phone: noPhone,
        address: noAddress,
        name: Object.fromEntries(langs.map((lang, index) => [lang, names[index] ?? 0])),
      },
      categories: (categories ?? []).map((category, index) => ({
        ...category,
        places: perCategory[index] ?? 0,
        hidden: hiddenPerCategory[index] ?? 0,
      })),
      // Live places only: a hidden one is nobody's to visit, so nothing to check.
      stale,
      brands,
      reviews_waiting: reviewsWaiting,
      suggestions_new: suggestionsNew,
    },
  })
})

// GET /v1/admin/activity - what was changed, newest first.
//
//   ?place_id=4     one place's history: itself, its photos, reviews, suggestions
//   ?table=brands   one kind of thing
//   ?before=120     the page after one that ended at id 120 (its `next`)
//
// The rows are written by triggers (db/migrations/0013_activity.sql); this only
// reads them, and adds each place as it is now so the dashboard can name and
// link it without looking every one up.
//
// An entry is one write, and is always sent whole - a filter or a page size
// decides which writes are listed, never how much of one. Undo reverses what
// the dashboard was given, so half a write here would be half an undo: a
// deleted place back without its photos, 60 of 80 hidden places shown again.
writes.get('/admin/activity', async (c) => {
  const limit = Math.min(ACTIVITY_PAGE_MAX, Math.max(1, Number(c.req.query('limit') ?? 50) || 50))
  const before = c.req.query('before')
  const placeId = c.req.query('place_id')
  const table = c.req.query('table')
  if (table !== undefined && !ACTIVITY_TABLES.includes(table as ActivityTable)) {
    throw badRequest(`table must be one of: ${ACTIVITY_TABLES.join(', ')}`)
  }

  const supabase = db(c.env)
  // One more than a page, to know whether there is another.
  let query = supabase.from('activity').select('*').order('id', { ascending: false }).limit(limit + 1)
  if (before !== undefined) query = query.lt('id', parseId(before))
  if (placeId !== undefined) query = query.eq('place_id', parseId(placeId))
  if (table) query = query.eq('table_name', table)

  const { data, error } = await query
  if (error) throw fromPostgres(error, 'list activity')

  const rows = (data ?? []) as Omit<ActivityRow, 'place'>[]
  let entries = rows.slice(0, limit)
  let next: number | null = null
  if (rows.length > limit) {
    // A page must not end halfway through one statement - "Hid 5 places" on
    // this page and "Hid 2 places" on the next would both be wrong. The rows
    // sharing the cut-off's `at` move to the next page together, unless that
    // statement alone is more than a page: then completeWrites fetches the rest.
    const cut = rows[limit]!.at
    const whole = entries.filter((row) => row.at !== cut)
    if (whole.length > 0) entries = whole
  }
  entries = await completeWrites(supabase, entries)
  if (rows.length > limit) {
    // Past everything of the last write, now that it is all here.
    const last = entries[entries.length - 1]!.at
    next = Math.min(...entries.filter((row) => row.at === last).map((row) => row.id))
  }

  const placeIds = [...new Set(entries.map((row) => row.place_id).filter((id): id is number => id != null))]
  const places = new Map<number, ActivityRow['place']>()
  await Promise.all(
    chunks(placeIds).map(async (ids) => {
      const { data: found, error: placesError } = await supabase
        .from('places')
        .select('id, slug, name, branch')
        .in('id', ids)
      if (placesError) throw fromPostgres(placesError, 'list activity places')
      for (const place of found ?? []) places.set(Number(place.id), place as ActivityRow['place'])
    }),
  )

  // Which of these an undo has already reversed (0014_undo.sql stamps undo_of
  // on what it writes). Before 0014 has run the column is missing: then
  // nothing is undone yet, and the log itself must still show.
  const undone = await undoneAmong(supabase, entries.map((row) => row.id))

  noStore(c)
  return c.json({
    data: {
      entries: entries.map((row) => ({
        ...row,
        place: row.place_id != null ? (places.get(Number(row.place_id)) ?? null) : null,
        undone: undone.has(Number(row.id)),
      })),
      next,
    } satisfies ActivityPage,
  })
})

// POST /v1/activity/undo - put back what one entry of the log changed.
//
// The work is one database function (db/migrations/0014_undo.sql), so the
// rows of the entry - a place and the photos deleted with it - come back
// together or not at all. It refuses, rather than overwrite, anything changed
// again since.
writes.post('/activity/undo', async (c) => {
  const { ids } = await parseBody(c, UndoActivitySchema)

  const { data, error } = await db(c.env).rpc('undo_activity', { entry_ids: ids })
  if (error) {
    // The function's own refusals carry a message written for a person.
    if (error.code === 'PM404') throw notFound(error.message)
    if (error.code === 'PM400' || error.code === 'PM409') throw badRequest(error.message)
    if (error.code === '23505') throw badRequest('It can’t come back: its web address (slug) is now used by something else')
    // Postgres words the two ways round differently: removing a row others
    // point at is an "update or delete", putting one back is an "insert or update".
    if (error.code === '23503' && error.message.startsWith('update or delete')) {
      throw badRequest('It can’t be removed: places still use it. Move them to another one first')
    }
    if (error.code === '23503') throw badRequest('It can’t come back: something it belonged to has been deleted since')
    throw fromPostgres(error, 'undo')
  }

  // An undo can touch any table, so every cached list may be stale.
  await purgeEverything(c.env)
  noStore(c)
  return c.json({ data: { undone: Number(data ?? 0) } })
})

// -------------------------------------------------------- searches that missed

// GET /v1/admin/search-misses?limit=20 - what people looked for and did not
// find (0015_search_misses.sql), most asked first. Neither the dealt-with nor
// the ignored. `total` is how many terms are on the list altogether.
writes.get('/admin/search-misses', async (c) => {
  const limit = Math.min(SEARCH_MISSES_MAX, Math.max(1, Number(c.req.query('limit') ?? 20) || 20))

  const { data, error, count } = await db(c.env)
    .from('search_misses')
    .select('term, search_count, assistant_count, total, first_at, last_at', { count: 'exact' })
    .is('dismissed_at', null)
    .eq('ignored', false)
    .order('total', { ascending: false })
    .order('last_at', { ascending: false })
    .limit(limit)

  if (error) throw fromPostgres(error, 'list search misses')
  noStore(c)
  return c.json({ data: { terms: (data ?? []) as SearchMiss[], total: count ?? 0 } satisfies SearchMissList })
})

// POST /v1/search-misses/dismiss - take terms off that list: dealt with
// (they come back if missed again), or with `ignore`, for good.
writes.post('/search-misses/dismiss', async (c) => {
  const { terms, ignore } = await parseBody(c, DismissSearchMissesSchema)

  const { data, error } = await db(c.env)
    .from('search_misses')
    .update(ignore ? { ignored: true } : { dismissed_at: new Date().toISOString() })
    // Not .in(): it leaves a quote in the value as it is, and people do search
    // for "tea house" with the quotes on.
    .filter('term', 'in', inList(terms))
    .select('term')

  if (error) throw fromPostgres(error, 'dismiss search misses')
  noStore(c)
  return c.json({ data: { dismissed: data?.length ?? 0 } })
})

// GET /v1/admin/places/similar?name=Shwe Ba&name=ရွှေဘ&lat=16.8&lng=96.15
//     &brand_id=7&branch=Junction City&exclude=12
//
// Places that may be the one being entered: the same or a similar name (in
// any language), the same branch of the same brand, or a pin within a few
// metres. Hidden places too - a hidden duplicate is still a duplicate. Before
// /admin/places/:id, which would otherwise read "similar" as an id.
writes.get('/admin/places/similar', async (c) => {
  const number = (value: string | undefined) => {
    if (value === undefined || value.trim() === '') return null
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) throw badRequest('lat, lng, brand_id and exclude must be numbers')
    return parsed
  }
  const lat = number(c.req.query('lat'))
  const lng = number(c.req.query('lng'))
  const probe: Probe = {
    names: (c.req.queries('name') ?? []).map((name) => name.slice(0, 200)),
    branches: (c.req.queries('branch') ?? []).map((branch) => branch.slice(0, 200)),
    brandId: number(c.req.query('brand_id')),
    // Half a point is no point.
    lat: lat !== null && lng !== null ? lat : null,
    lng: lat !== null && lng !== null ? lng : null,
    exclude: number(c.req.query('exclude')),
  }

  noStore(c)
  if (probe.names.every((name) => !name.trim()) && probe.lat === null) {
    return c.json({ data: [] as SimilarPlace[] })
  }

  const { data, error } = await db(c.env)
    .from('places')
    .select('id, slug, name, branch, brand_id, lat, lng, is_active')
    .order('id', { ascending: true })
    .range(0, 4999)
  if (error) throw fromPostgres(error, 'find similar places')

  return c.json({ data: findSimilar(probe, (data ?? []) as Candidate[], SIMILAR_MAX) })
})

writes.get('/admin/places/:id', async (c) => {
  const id = parseId(c.req.param('id'))

  const { data, error } = await db(c.env).from('places').select('*').eq('id', id).maybeSingle()
  if (error) throw fromPostgres(error, 'read place')
  if (!data) throw notFound(`Place ${id} not found`)

  noStore(c)
  return c.json({ data })
})

writes.get('/admin/places/:id/images', async (c) => {
  const id = parseId(c.req.param('id'))

  const { data, error } = await db(c.env)
    .from('place_images')
    .select('*')
    .eq('place_id', id)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })

  if (error) throw fromPostgres(error, 'list images')
  noStore(c)
  return c.json({ data: data ?? [] })
})

// ------------------------------------------------- catalogs: amenities, categories
//
// Two tables with the same shape - a slug, a localized name, an icon, a sort
// order - and therefore the same three writes. Registered from one place so a
// fix to the error handling or the cache purge cannot land on one and miss the
// other. Places are not here: that one purges by slug as well as id, so it is
// written out below.

interface Catalog {
  /** Mounted under /v1, so '/amenities' becomes POST /v1/amenities. */
  path: string
  table: string
  /** Used in error messages: "create amenity", "Amenity 4 not found". */
  noun: string
  create: z.ZodType<object>
  update: z.ZodType<object>
  purge: (env: Env) => Promise<void>
}

function catalogWrites({ path, table, noun, create, update, purge }: Catalog) {
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1)

  writes.post(path, async (c) => {
    const body = await parseBody(c, create)

    const { data, error } = await db(c.env).from(table).insert(body).select().single()
    if (error) throw fromPostgres(error, `create ${noun}`)

    await purge(c.env)
    noStore(c)
    return c.json({ data }, 201)
  })

  writes.patch(`${path}/:id`, async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await parseBody(c, update)

    const { data, error } = await db(c.env)
      .from(table)
      .update(body)
      .eq('id', id)
      .select()
      .maybeSingle()

    if (error) throw fromPostgres(error, `update ${noun}`)
    if (!data) throw notFound(`${Noun} ${id} not found`)

    await purge(c.env)
    noStore(c)
    return c.json({ data })
  })

  writes.delete(`${path}/:id`, async (c) => {
    const id = parseId(c.req.param('id'))

    const { data, error } = await db(c.env)
      .from(table)
      .delete()
      .eq('id', id)
      .select()
      .maybeSingle()

    if (error) throw fromPostgres(error, `delete ${noun}`)
    if (!data) throw notFound(`${Noun} ${id} not found`)

    await purge(c.env)
    noStore(c)
    return c.json({ data })
  })
}

// Deleting these two behaves differently, and the difference is the database's,
// not this code's. A category is refused by `on delete restrict` while it still
// holds places, which arrives here as a 400. Nothing refers to an amenity - a
// place stores the slug as text - so that delete always succeeds and the slug
// simply stops resolving.
catalogWrites({
  path: '/amenities',
  table: 'amenities',
  noun: 'amenity',
  create: CreateAmenitySchema,
  update: UpdateAmenitySchema,
  purge: purgeAmenities,
})

// Deleting a brand is refused while places still point at it (on delete
// restrict), the same as a category - see fromPostgres for the message.
catalogWrites({
  path: '/brands',
  table: 'brands',
  noun: 'brand',
  create: CreateBrandSchema,
  update: UpdateBrandSchema,
  purge: purgeBrands,
})

catalogWrites({
  path: '/categories',
  table: 'categories',
  noun: 'category',
  create: CreateCategorySchema,
  update: UpdateCategorySchema,
  purge: purgeCategories,
})

// -------------------------------------------------------------------- places

const NEEDS_0017 = 'Places cannot be closed for now yet: run db/migrations/0017_closure.sql first'

/**
 * Writes a place on a database that may not have the newest columns yet: an
 * API deployed before its migration has run must still save places. PostgREST
 * names the column it does not know (PGRST204); one that can wait - the
 * checked date, a closure that is only being left empty - is dropped and the
 * write tried again. Closing a place for real cannot be dropped quietly.
 */
async function writePlace<R extends { error: { code?: string; message: string } | null }>(
  row: Record<string, unknown>,
  write: (row: Record<string, unknown>) => PromiseLike<R>,
): Promise<R> {
  const result = await write(row)
  if (result.error?.code !== 'PGRST204') return result

  const column = /'(\w+)' column/.exec(result.error.message)?.[1]
  if (column === 'closure' && row.closure) {
    throw badRequest(NEEDS_0017)
  }
  if ((column !== 'closure' && column !== 'checked_at') || !(column in row)) return result
  const { [column]: _dropped, ...rest } = row
  return writePlace(rest, write)
}

writes.post('/places', async (c) => {
  const body = await parseBody(c, CreatePlaceSchema)

  const { data, error } = await writePlace(body, (row) => db(c.env).from('places').insert(row).select().single())
  if (error) throw fromPostgres(error, 'create place')

  await purgePlace(c.env, data.id, data.slug, { branch: data.brand_id != null })
  noStore(c)
  return c.json({ data }, 201)
})

// POST /v1/places/:id/checked - "Still correct": an editor looked and nothing
// needed changing. Only checked_at moves, so the public site is untouched and
// nothing is purged; the activity log ignores it (0016_checked_at.sql).
writes.post('/places/:id/checked', async (c) => {
  const id = parseId(c.req.param('id'))
  const { data, error } = await db(c.env)
    .from('places')
    .update({ checked_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, checked_at')
    .maybeSingle()

  if (error) throw fromPostgres(error, 'mark place checked')
  if (!data) throw notFound(`Place ${id} not found`)

  noStore(c)
  return c.json({ data })
})

writes.patch('/places/:id', async (c) => {
  const id = parseId(c.req.param('id'))
  const body = await parseBody(c, UpdatePlaceSchema)
  const supabase = db(c.env)

  // The old slug is cached under its own key, so it has to be purged too - a
  // rename would otherwise leave the previous URL serving the previous data.
  const { data: before } = await supabase.from('places').select('slug, brand_id').eq('id', id).maybeSingle()

  // Saved from its own form: an editor has had the whole place in front of
  // them, so it counts as checked (0016_checked_at.sql).
  // `?checked=false`: changed by a tool, with nobody looking at the rest of it.
  const checked = c.req.query('checked') === 'false' ? {} : { checked_at: new Date().toISOString() }
  const { data, error } = await writePlace({ ...body, ...checked }, (row) =>
    supabase.from('places').update(row).eq('id', id).select().maybeSingle(),
  )

  if (error) throw fromPostgres(error, 'update place')
  if (!data) throw notFound(`Place ${id} not found`)

  // Joining, leaving or moving between brands changes the sisters on both
  // sides, so either end being a branch is enough.
  const branch = data.brand_id != null || before?.brand_id != null
  await purgePlace(c.env, id, data.slug, { branch })
  if (before?.slug && before.slug !== data.slug && !branch) await purgePlace(c.env, id, before.slug)

  noStore(c)
  return c.json({ data })
})

// PATCH /v1/places - one change to many places: the dashboard's bulk bar.
//
// One UPDATE ... WHERE id IN (...), so the batch lands or fails as a whole,
// and one purge for all of it. Ids that match no place are not an error - one
// may have been deleted in another tab - they are reported back as missing.
writes.patch('/places', async (c) => {
  const { ids, changes } = await parseBody(c, BulkUpdatePlacesSchema)

  // Leaving a brand leaves its branch name behind too, as on the single form:
  // otherwise the now-independent place still reads "Shwe Ba · Junction City".
  const { checked, ...columns } = changes
  const update: Record<string, unknown> = changes.brand_id === null ? { ...columns, branch: null } : { ...columns }
  if (checked) update.checked_at = new Date().toISOString()

  const { data, error } = await db(c.env).from('places').update(update).in('id', ids).select('id')
  if (error?.code === 'PGRST204' && 'closure' in update) throw badRequest(NEEDS_0017)
  if (error) throw fromPostgres(error, 'update places')

  const updated = (data ?? []).map((row) => Number(row.id))
  const found = new Set(updated)
  if (updated.length > 0) await purgePlaces(c.env)

  noStore(c)
  return c.json({ data: { updated, missing: ids.filter((id) => !found.has(id)) } })
})

writes.delete('/places/:id', async (c) => {
  const id = parseId(c.req.param('id'))

  const { data, error } = await db(c.env)
    .from('places')
    .delete()
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw fromPostgres(error, 'delete')
  if (!data) throw notFound(`Place ${id} not found`)

  // place_images rows cascade, but the files stay on ImageKit. Deleting them
  // there is a separate, deliberate step - an accidental delete here should be
  // recoverable from the nightly dump plus the untouched CDN.
  await purgePlace(c.env, id, data.slug, { branch: data.brand_id != null })
  noStore(c)
  return c.json({ data })
})

// -------------------------------------------------------------------- images

/**
 * Records an image already uploaded to the CDN. The API never receives file
 * bytes: resizing costs far more than the 10 ms CPU budget, so the upload is
 * done by the CLI (Part 3) or by the dashboard's own server side.
 */
writes.post('/places/:id/images', async (c) => {
  const placeId = parseId(c.req.param('id'))
  const body = await parseBody(c, CreatePlaceImageSchema)
  const supabase = db(c.env)

  const { data: place } = await supabase.from('places').select('slug, brand_id').eq('id', placeId).maybeSingle()
  if (!place) throw notFound(`Place ${placeId} not found`)

  const { data, error } = await supabase
    .from('place_images')
    .insert({ ...body, place_id: placeId })
    .select()
    .single()

  if (error) throw fromPostgres(error, 'create image')

  // A branch's first photo is on its sisters' pages, in their branch lists.
  await purgePlace(c.env, placeId, place.slug, { branch: place.brand_id != null })
  noStore(c)
  return c.json({ data }, 201)
})

writes.delete('/images/:imageId', async (c) => {
  const imageId = parseId(c.req.param('imageId'))

  const { data, error } = await db(c.env)
    .from('place_images')
    .delete()
    .eq('id', imageId)
    .select('id, place_id, place:places(brand_id)')
    .maybeSingle()

  if (error) throw fromPostgres(error, 'delete')
  if (!data) throw notFound(`Image ${imageId} not found`)

  const owner = (Array.isArray(data.place) ? data.place[0] : data.place) as { brand_id: number | null } | null
  await purgePlace(c.env, data.place_id, undefined, { branch: owner?.brand_id != null })
  noStore(c)
  return c.json({ data })
})

/** Whole-list reorder - simpler to reason about than per-image sort values. */
writes.patch('/places/:id/images/reorder', async (c) => {
  const placeId = parseId(c.req.param('id'))
  const { image_ids } = await parseBody(c, ReorderImagesSchema)
  const supabase = db(c.env)

  const { data: owned, error: readError } = await supabase
    .from('place_images')
    .select('id')
    .eq('place_id', placeId)

  if (readError) throw fromPostgres(readError, 'reorder')
  if (!owned || owned.length === 0) throw notFound(`Place ${placeId} has no images`)

  // Refuse a partial or foreign list outright. Applying it would leave some
  // images with stale sort values and no way to tell from the result.
  const ownedIds = new Set(owned.map((row) => row.id as number))
  const sameSize = ownedIds.size === image_ids.length
  const allOwned = image_ids.every((id) => ownedIds.has(id))
  if (!sameSize || !allOwned) {
    throw badRequest('image_ids must list exactly the images belonging to this place')
  }

  for (const [index, id] of image_ids.entries()) {
    const { error } = await supabase
      .from('place_images')
      .update({ sort_order: (index + 1) * 10 })
      .eq('id', id)
    if (error) throw fromPostgres(error, 'reorder')
  }

  const { data: place } = await supabase.from('places').select('slug, brand_id').eq('id', placeId).maybeSingle()
  await purgePlace(c.env, placeId, place?.slug, { branch: place?.brand_id != null })

  noStore(c)
  return c.json({ data: { image_ids } })
})
