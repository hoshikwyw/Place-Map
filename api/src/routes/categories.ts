import { Hono } from 'hono'
import { PaginationSchema, PlaceFiltersSchema } from '@place-map/shared'
import { CATEGORY_COLUMNS, PLACE_COLUMNS, db } from '../db.js'
import { cacheKey, cached } from '../lib/cache.js'
import { catalogList } from '../lib/catalog.js'
import { applyPlaceFilters, filterKey } from '../lib/filters.js'
import { internal, notFound } from '../lib/errors.js'
import { fetchPage } from '../lib/page.js'
import { list, paginate } from '../lib/response.js'
import { toPlaceSummaries } from '../lib/brands.js'
import { toCategory } from '../lib/serialize.js'
import { parseQuery } from '../lib/validate.js'
import type { AppBindings } from '../types.js'

export const categories = new Hono<AppBindings>()

// GET /v1/categories
categories.get('/', (c) =>
  catalogList(c, {
    table: 'categories',
    columns: CATEGORY_COLUMNS,
    cacheKey: cacheKey.categories(c.get('lang')),
    toItem: toCategory,
  }),
)

// GET /v1/categories/:slug/places?page=1&limit=20
categories.get('/:slug/places', async (c) => {
  const slug = c.req.param('slug')
  const { page, limit } = parseQuery(c, PaginationSchema)
  const filters = parseQuery(c, PlaceFiltersSchema)
  const lang = c.get('lang')
  const fallback = c.env.DEFAULT_LANG
  const supabase = db(c.env)

  // Resolved separately so an unknown slug is a 404 rather than an empty list -
  // clients need to tell "no such category" from "category has no places yet".
  const { data: category, error: categoryError } = await supabase
    .from('categories')
    .select('id')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle()

  if (categoryError) throw internal(categoryError.message)
  if (!category) throw notFound(`Category '${slug}' not found`)

  const payload = await cached(
    c.env,
    cacheKey.categoryPlaces(slug, lang, page, limit) + ':' + filterKey(filters),
    300,
    async () => {
      const { from, to } = paginate(page, limit, 0)
      const { data, error, count } = await fetchPage(
        (start, end) =>
          applyPlaceFilters(
            supabase
              .from('places')
              .select(PLACE_COLUMNS, { count: 'exact' })
              .eq('category_id', category.id)
              .eq('is_active', true),
            filters,
          )
            .order('sort_order', { ascending: true })
            .order('id', { ascending: true })
            .range(start, end),
        from,
        to,
      )

      if (error) throw internal(error.message)

      return {
        rows: await toPlaceSummaries(c.env, data ?? [], lang, fallback),
        total: count ?? 0,
      }
    },
  )

  const { meta } = paginate(page, limit, payload.total)
  return list(c, payload.rows, meta)
})
