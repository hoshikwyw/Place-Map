import { Hono } from 'hono'
import { PlaceFiltersSchema, SearchQuerySchema } from '@place-map/shared'
import { PLACE_COLUMNS, db } from '../db.js'
import { internal, notFound } from '../lib/errors.js'
import { applyPlaceFilters } from '../lib/filters.js'
import { escapeLike } from '../lib/like.js'
import { fetchPage } from '../lib/page.js'
import { CACHE_CONTROL, list, paginate } from '../lib/response.js'
import { toPlaceSummaries } from '../lib/brands.js'
import { parseQuery } from '../lib/validate.js'
import type { AppBindings } from '../types.js'

export const search = new Hono<AppBindings>()

/**
 * Ids of the live brands whose name, in any language, contains the term -
 * case-insensitive, like the place match beside it.
 */
async function brandsNamed(supabase: ReturnType<typeof db>, term: string): Promise<number[]> {
  const { data, error } = await supabase.from('brands').select('id, name').eq('is_active', true)
  if (error) throw internal(error.message)

  const needle = term.toLocaleLowerCase()
  return (data ?? [])
    .filter((brand) =>
      Object.values((brand.name ?? {}) as Record<string, unknown>).some(
        (value) => typeof value === 'string' && value.toLocaleLowerCase().includes(needle),
      ),
    )
    .map((brand) => Number(brand.id))
}

// GET /v1/search?q=...&category=...&page=1&limit=20
//
// Matches `search_text` (migrations 0002, 0012): every locale's name, branch
// name and description plus the address, flattened into one column - and the
// branches of any brand whose name matches. So "ကော်ဖီ" finds the Myanmar name
// and "cafe" finds the English one without the client choosing a language.
//
// Not cached in KV - the key space is unbounded and mostly one-shot queries.
// The 60s edge cache absorbs the repeats that matter.
search.get('/', async (c) => {
  const { q, category, page, limit } = parseQuery(c, SearchQuerySchema)
  const filters = parseQuery(c, PlaceFiltersSchema)
  const lang = c.get('lang')
  const fallback = c.env.DEFAULT_LANG
  const supabase = db(c.env)

  // Quotes go with the other PostgREST syntax (the match below is quoted), and
  // surrounding spaces too - a term of only quotes or spaces used to reach the
  // filter as "**" or "* *" and match nearly every place. Checked for empty
  // after all of that, not before.
  const term = escapeLike(q).replace(/"/g, '').trim()
  if (!term) {
    return list(c, [], { page, limit, total: 0, has_more: false }, CACHE_CONTROL.search)
  }

  let categoryId: number | undefined

  if (category) {
    const { data: found, error: categoryError } = await supabase
      .from('categories')
      .select('id')
      .eq('slug', category)
      .eq('is_active', true)
      .maybeSingle()

    if (categoryError) throw internal(categoryError.message)
    if (!found) throw notFound(`Category '${category}' not found`)

    categoryId = found.id
  }

  // A brand's name is in its own table, so search_text cannot hold it - and a
  // branch may well be named after its street rather than its brand. The
  // brands whose name matches are looked up here, and their branches join the
  // results. Brands are a short list; matching it here is one cheap query.
  const brandIds = await brandsNamed(supabase, term)

  // Quoted in the or() filter so a full stop or a space in the term stays part
  // of the value; escapeLike has already removed what PostgREST would read as
  // syntax, and the quote itself goes too.
  const matches = brandIds.length
    ? `search_text.ilike."*${term}*",brand_id.in.(${brandIds.join(',')})`
    : `search_text.ilike."*${term}*"`

  const { from, to } = paginate(page, limit, 0)
  const { data, error, count } = await fetchPage(
    (start, end) => {
      let query = applyPlaceFilters(
        supabase
          .from('places')
          .select(PLACE_COLUMNS, { count: 'exact' })
          .eq('is_active', true)
          // A hidden category hides its places from search too, as from every
          // list - and a brand-name match must not bring them back.
          .eq('category.is_active', true)
          .or(matches),
        filters,
      )
      if (categoryId !== undefined) query = query.eq('category_id', categoryId)
      return query.order('sort_order', { ascending: true }).order('id', { ascending: true }).range(start, end)
    },
    from,
    to,
  )

  if (error) throw internal(error.message)

  const rows = await toPlaceSummaries(c.env, data ?? [], lang, fallback)
  const { meta } = paginate(page, limit, count ?? 0)

  return list(c, rows, meta, CACHE_CONTROL.search)
})
