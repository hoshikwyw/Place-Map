import { Hono } from 'hono'
import { BRAND_COLUMNS, PLACE_COLUMNS, db } from '../db.js'
import { cacheKey, cached } from '../lib/cache.js'
import { internal, notFound } from '../lib/errors.js'
import { item } from '../lib/response.js'
import { toBrand, toPlaceSummary } from '../lib/serialize.js'
import type { AppBindings } from '../types.js'

export const brands = new Hono<AppBindings>()

/**
 * Every live branch on one page. A brand in this directory is a handful of
 * locations, not hundreds; the cap is a guard, not a pager waiting to be built.
 */
const BRANCHES_MAX = 100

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
