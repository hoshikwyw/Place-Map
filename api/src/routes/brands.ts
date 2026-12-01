import { Hono } from 'hono'
import { BRAND_COLUMNS, PLACE_COLUMNS, db } from '../db.js'
import { cacheKey, cached } from '../lib/cache.js'
import { internal, notFound } from '../lib/errors.js'
import { CACHE_CONTROL, item, list } from '../lib/response.js'
import { toBrand, toBrandSummary, toPlaceSummary } from '../lib/serialize.js'
import type { AppBindings } from '../types.js'

export const brands = new Hono<AppBindings>()

/**
 * Every live branch on one page. A brand in this directory is a handful of
 * locations, not hundreds; the cap is a guard, not a pager waiting to be built.
 */
const BRANCHES_MAX = 100

// GET /v1/brands
//
// Every live brand that has at least one live branch - the website's sitemap
// is the reason it exists. A brand with no reachable branch would only lead to
// an empty page, so it is left out rather than listed with a count of zero.
// Unpaged: a directory has a handful of brands, and the cap below is a guard.
brands.get('/', async (c) => {
  const lang = c.get('lang')
  const fallback = c.env.DEFAULT_LANG

  const rows = await cached(c.env, cacheKey.brandList(lang), 300, async () => {
    const supabase = db(c.env)
    const [brandRows, branchRows] = await Promise.all([
      // No limit here: brands with no live branch are filtered out below, and a
      // cap applied first could spend itself on those.
      supabase.from('brands').select(BRAND_COLUMNS).eq('is_active', true).order('slug', { ascending: true }),
      // Live branches only - the same two conditions as every public list.
      supabase
        .from('places')
        .select('brand_id, category:categories!inner(is_active)')
        .not('brand_id', 'is', null)
        .eq('is_active', true)
        .eq('category.is_active', true),
    ])
    if (brandRows.error) throw internal(brandRows.error.message)
    if (branchRows.error) throw internal(branchRows.error.message)

    const counts = new Map<number, number>()
    for (const row of branchRows.data ?? []) {
      const id = Number(row.brand_id)
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }

    return (brandRows.data ?? [])
      .filter((brand) => (counts.get(Number(brand.id)) ?? 0) > 0)
      .map((brand) => toBrandSummary(c.env, brand, lang, fallback, counts))
  })

  return list(c, rows, { page: 1, limit: rows.length, total: rows.length, has_more: false }, CACHE_CONTROL.list)
})

// GET /v1/brands/:slug
//
// A brand and every live branch of it - the website's brand page, and the
// place a branch page's "One of 3 locations" links to. A hidden brand is a 404,
// the same as a hidden place: its branches are still listed, as independent
// places, but the brand itself is not something to show.
brands.get('/:slug', async (c) => {
  const slug = c.req.param('slug')
  const lang = c.get('lang')
  const fallback = c.env.DEFAULT_LANG

  // No real slug starts with "_" (SlugSchema), and "_list" would read the brand
  // list's own cache entry back as if it were a brand.
  if (slug.startsWith('_')) throw notFound(`Brand '${slug}' not found`)

  const brand = await cached(c.env, cacheKey.brand(slug, lang), 300, async () => {
    const supabase = db(c.env)
    const { data: row, error } = await supabase
      .from('brands')
      .select(BRAND_COLUMNS)
      .eq('slug', slug)
      .eq('is_active', true)
      .maybeSingle()

    if (error) throw internal(error.message)
    if (!row) throw notFound(`Brand '${slug}' not found`)

    // "Live" as everywhere else: the place and its category both active.
    const { data: branches, error: branchError } = await supabase
      .from('places')
      .select(PLACE_COLUMNS)
      .eq('brand_id', row.id)
      .eq('is_active', true)
      .eq('category.is_active', true)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
      .limit(BRANCHES_MAX)

    if (branchError) throw internal(branchError.message)

    const rows = branches ?? []
    const counts = new Map([[Number(row.id), rows.length]])
    return toBrand(
      c.env,
      row,
      lang,
      fallback,
      rows.map((branch) => toPlaceSummary(c.env, branch, lang, fallback, counts)),
    )
  })

  return item(c, brand)
})
