import 'server-only'
import type {
  ActivityPage,
  ActivityTable,
  Meta,
  PlaceLink,
  ReviewRow,
  SearchMissList,
  SimilarPlace,
  SuggestionRow,
  SuggestionStatus,
  WriteClosure,
} from '@place-map/shared'
import { env } from './env'

/**
 * The dashboard's only route to data, and it runs on the server exclusively.
 *
 * `ADMIN_API_KEY` is attached here and never reaches the browser: reads happen
 * in server components, writes in server actions. That is also why the Worker's
 * CORS policy allows only GET and OPTIONS - even if the key leaked, a browser
 * could not spend it.
 */

/** Raw row as the write endpoints return it: jsonb intact, columns unflattened. */
export interface CategoryRow {
  id: number
  slug: string
  name: Record<string, string>
  icon: string | null
  /** Storage path of an uploaded icon, or null. */
  icon_image: string | null
  sort_order: number
  is_active: boolean
}

/** The amenity catalog, raw. Places reference these by `slug`, as text. */
export interface AmenityRow {
  id: number
  slug: string
  name: Record<string, string>
  icon: string | null
  /** Storage path of an uploaded icon, or null. */
  icon_image: string | null
  sort_order: number
  is_active: boolean
}

/**
 * A business with several locations, raw. Its branches are places whose
 * brand_id points here.
 */
export interface BrandRow {
  id: number
  slug: string
  name: Record<string, string>
  description: Record<string, string> | null
  /** Storage path of an uploaded logo, or null. */
  logo: string | null
  website: string | null
  links: PlaceLink[]
  is_active: boolean
  /** How many places point at this brand, hidden ones included. */
  branch_count: number
}

export interface PlaceRow {
  id: number
  category_id: number
  slug: string
  name: Record<string, string>
  /** The brand this place is a branch of, or null. */
  brand_id?: number | null
  /** The branch's own name, e.g. {"en": "Junction City"}. */
  branch?: Record<string, string> | null
  description: Record<string, string> | null
  address: string | null
  lat: number | null
  lng: number | null
  phone: string | null
  website: string | null
  opening_hours: Record<string, [string, string][]> | null
  /** Closed for now (0017_closure.sql); absent before that runs. May be over. */
  closure?: WriteClosure | null
  links?: PlaceLink[]
  // Flat, as the columns are: only the public API composes them into one
  // price object. The admin edits the columns.
  price_level?: number | null
  price_min?: number | null
  price_max?: number | null
  /** Slugs from the amenities table. */
  amenities?: string[]
  rating: number | null
  rating_count: number
  is_active: boolean
  sort_order: number
  /** When an editor last confirmed it (0016_checked_at.sql); absent before that runs. */
  checked_at?: string
  /** Only the list endpoint fills this: enough to draw a thumbnail. */
  images?: { storage_path: string; sort_order: number }[]
}

export interface ImageRow {
  id: number
  place_id: number
  storage_path: string
  telegram_file_id: string | null
  width: number | null
  height: number | null
  sort_order: number
}

/** Thrown with the API's own message, which is written to be shown to a human. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * A connection that never reached the API - the Worker is not running, the
 * URL is wrong, or the network is down. Undici reports all of those as a bare
 * "fetch failed", which names neither the address it tried nor what to do, so
 * it is rewritten here into something a reader can act on.
 */
function unreachable(url: string, cause: unknown): Error {
  const target = new URL(url).origin
  return new Error(
    `Cannot reach the API at ${target}. Start it with "pnpm dev" in api/, or check the API URL in this app’s environment.`,
    { cause },
  )
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${env.apiUrl}${path}`

  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': env.apiKey,
        ...init.headers,
      },
      // Admin screens must show what is actually stored, not a cached copy
      // from before the edit that brought the operator back to this page.
      cache: 'no-store',
    })
  } catch (error) {
    throw unreachable(url, error)
  }

  const body = (await response.json().catch(() => null)) as
    | { data?: T; error?: { message?: string } }
    | null

  if (!response.ok) {
    throw new ApiError(body?.error?.message ?? `Request failed (${response.status})`, response.status)
  }

  return body?.data as T
}

// ---------------------------------------------------------------------- reads
//
// These use `/v1/admin/*`, not the public routes. Two differences matter: the
// rows arrive raw, so an editor sees every translation at once, and inactive
// rows are included - the public API hides them, and something you cannot see
// is something you cannot publish again.

export const listCategories = () => request<CategoryRow[]>('/v1/admin/categories')

/**
 * Every place, not one page of them.
 *
 * The screens that count amenity usage have to see all of them: a count built
 * from the first page understates, and the delete warning that rests on it
 * would tell the operator a deletion costs less than it does. The admin list
 * endpoint caps a page at 100, so this walks the pages.
 *
 * Bounded rather than trusting the total: a wrong `total` would otherwise
 * spin here forever. The directory is planned for a few hundred places, so
 * twenty pages is far more than it should ever need.
 */
export async function listAllPlaces(): Promise<PlaceRow[]> {
  const PER_PAGE = 100
  const MAX_PAGES = 20

  const all: PlaceRow[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, meta } = await listPlaces({ page, limit: PER_PAGE })
    all.push(...data)
    if (all.length >= meta.total || data.length < PER_PAGE) break
  }
  return all
}

/** Which places: the list's own filters, without the paging. */
export interface PlaceFilter {
  categoryId?: number
  /** Only the branches of this brand. */
  brandId?: number
  query?: string
  /** Only live or only hidden places. */
  status?: 'live' | 'hidden' | 'closed'
  /** Only places still missing this: 'photo', 'map', or 'name:<locale>'. */
  missing?: string
}

/** Every place the filter matches, not one page of them - at most BULK_PLACES_MAX. */
export const listPlaceIds = (filter: PlaceFilter) => request<number[]>(`/v1/admin/places/ids?${filterParams(filter)}`)

function filterParams(options: PlaceFilter): URLSearchParams {
  const params = new URLSearchParams()
  if (options.categoryId) params.set('category_id', String(options.categoryId))
  if (options.status) params.set('status', options.status)
  if (options.missing) params.set('missing', options.missing)
  if (options.brandId) params.set('brand_id', String(options.brandId))
  if (options.query) params.set('q', options.query)
  return params
}

export async function listPlaces(
  options: PlaceFilter & { page?: number; limit?: number } = {},
): Promise<{ data: PlaceRow[]; meta: Meta }> {
  const params = filterParams(options)
  params.set('page', String(options.page ?? 1))
  params.set('limit', String(options.limit ?? 50))

  const response = await fetch(`${env.apiUrl}/v1/admin/places?${params}`, {
    headers: { 'X-API-Key': env.apiKey },
    cache: 'no-store',
  })

  if (!response.ok) throw new ApiError('Could not load places', response.status)
  return (await response.json()) as { data: PlaceRow[]; meta: Meta }
}

export const getPlace = (id: number) => request<PlaceRow>(`/v1/admin/places/${id}`)

/** The overview's numbers (GET /v1/admin/stats). */
export interface Stats {
  places: { total: number; live: number; hidden: number }
  missing: { photo: number; map: number; hours: number; phone: number; address: number; name: Record<string, number> }
  /** Live places nobody has checked for STALE_DAYS; null before 0016_checked_at.sql has run. */
  stale: number | null
  categories: {
    id: number
    slug: string
    name: Record<string, string>
    icon: string | null
    is_active: boolean
    places: number
    hidden: number
  }[]
  brands: number
  reviews_waiting: number
  suggestions_new: number
}

export const getStats = () => request<Stats>('/v1/admin/stats')

export const listImages = (placeId: number) =>
  request<ImageRow[]>(`/v1/admin/places/${placeId}/images`)

// --------------------------------------------------------------------- writes
// These return the raw row - an editor needs every translation, not one.

export const createCategory = (body: unknown) =>
  request<CategoryRow>('/v1/categories', { method: 'POST', body: JSON.stringify(body) })

export const updateCategory = (id: number, body: unknown) =>
  request<CategoryRow>(`/v1/categories/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteCategory = (id: number) =>
  request<CategoryRow>(`/v1/categories/${id}`, { method: 'DELETE' })

export const listBrands = () => request<BrandRow[]>('/v1/admin/brands')

export const createBrand = (body: unknown) =>
  request<BrandRow>('/v1/brands', { method: 'POST', body: JSON.stringify(body) })

export const updateBrand = (id: number, body: unknown) =>
  request<BrandRow>(`/v1/brands/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteBrand = (id: number) =>
  request<BrandRow>(`/v1/brands/${id}`, { method: 'DELETE' })

export const listAmenities = () => request<AmenityRow[]>('/v1/admin/amenities')

export const createAmenity = (body: unknown) =>
  request<AmenityRow>('/v1/amenities', { method: 'POST', body: JSON.stringify(body) })

export const updateAmenity = (id: number, body: unknown) =>
  request<AmenityRow>(`/v1/amenities/${id}`, { method: 'PATCH', body: JSON.stringify(body) })

export const deleteAmenity = (id: number) =>
  request<AmenityRow>(`/v1/amenities/${id}`, { method: 'DELETE' })

export const createPlace = (body: unknown) =>
  request<PlaceRow>('/v1/places', { method: 'POST', body: JSON.stringify(body) })

/** `checked: false` for a change nobody looked the place over for: it stays on "To check". */
export const updatePlace = (id: number, body: unknown, { checked = true } = {}) =>
  request<PlaceRow>(`/v1/places/${id}${checked ? '' : '?checked=false'}`, { method: 'PATCH', body: JSON.stringify(body) })

/** One change to many places (PATCH /v1/places): the bulk bar on the places list. */
export const bulkUpdatePlaces = (
  ids: number[],
  changes: { is_active?: boolean; category_id?: number; brand_id?: number | null; checked?: true; closure?: WriteClosure | null },
) =>
  request<{ updated: number[]; missing: number[] }>('/v1/places', {
    method: 'PATCH',
    body: JSON.stringify({ ids, changes }),
  })

export const deletePlace = (id: number) =>
  request<PlaceRow>(`/v1/places/${id}`, { method: 'DELETE' })

export const addImage = (placeId: number, body: unknown) =>
  request<ImageRow>(`/v1/places/${placeId}/images`, { method: 'POST', body: JSON.stringify(body) })

export const deleteImage = (imageId: number) =>
  request<{ id: number }>(`/v1/images/${imageId}`, { method: 'DELETE' })

export const reorderImages = (placeId: number, imageIds: number[]) =>
  request<{ image_ids: number[] }>(`/v1/places/${placeId}/images/reorder`, {
    method: 'PATCH',
    body: JSON.stringify({ image_ids: imageIds }),
  })

// ---------------------------------------------------------------- suggestions
//
// The one thing in this dashboard that nobody here wrote: messages from
// visitors. They are never published, so everything about them is read here or
// nowhere.

export const listSuggestions = (status?: SuggestionStatus) =>
  request<SuggestionRow[]>(`/v1/admin/suggestions${status ? `?status=${status}` : ''}`)

export const markSuggestion = (id: number, status: SuggestionStatus) =>
  request<SuggestionRow>(`/v1/suggestions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })

export const deleteSuggestion = (id: number) =>
  request<SuggestionRow>(`/v1/suggestions/${id}`, { method: 'DELETE' })

// -------------------------------------------------------------------- reviews
//
// Nothing a visitor writes is visible until one of these publishes it.

/** Several suggestions at once - the bulk bar on the suggestions inbox. */
export const markSuggestions = (ids: number[], status: SuggestionStatus) =>
  request<{ updated: number[] }>('/v1/suggestions', { method: 'PATCH', body: JSON.stringify({ ids, status }) })

export const deleteSuggestions = (ids: number[]) =>
  request<{ deleted: number[] }>(`/v1/suggestions?ids=${ids.join(',')}`, { method: 'DELETE' })

/** Several reviews at once - the bulk bar on the reviews inbox. */
export const setReviewsPublished = (ids: number[], isPublished: boolean) =>
  request<{ updated: number[] }>('/v1/reviews', {
    method: 'PATCH',
    body: JSON.stringify({ ids, is_published: isPublished }),
  })

export const deleteReviews = (ids: number[]) =>
  request<{ deleted: number[] }>(`/v1/reviews?ids=${ids.join(',')}`, { method: 'DELETE' })

export const listReviews = (published?: boolean) =>
  request<ReviewRow[]>(
    `/v1/admin/reviews${published === undefined ? '' : `?published=${published}`}`,
  )

export const setReviewPublished = (id: number, isPublished: boolean) =>
  request<ReviewRow>(`/v1/reviews/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ is_published: isPublished }),
  })

export const deleteReview = (id: number) =>
  request<ReviewRow>(`/v1/reviews/${id}`, { method: 'DELETE' })

// ------------------------------------------------------------------- activity
//
// What was changed and what it was before - written by the database itself
// (db/migrations/0013_activity.sql), only ever read here.

export const listActivity = (options: { placeId?: number; table?: ActivityTable; before?: number; limit?: number } = {}) => {
  const params = new URLSearchParams()
  if (options.placeId) params.set('place_id', String(options.placeId))
  if (options.table) params.set('table', options.table)
  if (options.before) params.set('before', String(options.before))
  params.set('limit', String(options.limit ?? 50))
  return request<ActivityPage>(`/v1/admin/activity?${params}`)
}

/** Put back what one entry of the log changed: every row id of the entry, together. */
export const undoActivity = (ids: number[]) =>
  request<{ undone: number }>('/v1/activity/undo', { method: 'POST', body: JSON.stringify({ ids }) })

/** What people searched for and did not find, most asked first. */
export const listSearchMisses = (limit = 20) =>
  request<SearchMissList>(`/v1/admin/search-misses?limit=${limit}`)

/** Off the list: dealt with (back if missed again), or with `ignore`, for good. */
export const dismissSearchMisses = (terms: string[], ignore = false) =>
  request<{ dismissed: number }>('/v1/search-misses/dismiss', {
    method: 'POST',
    body: JSON.stringify({ terms, ignore }),
  })

/** What the place form has typed so far, for the duplicate check. */
export interface SimilarProbe {
  names: string[]
  branches: string[]
  brandId: number | null
  lat: number | null
  lng: number | null
  exclude: number | null
}

/** Places that may be the one being entered - "Already here?" on the form. */
export const findSimilarPlaces = (probe: SimilarProbe) => {
  const params = new URLSearchParams()
  for (const name of probe.names) params.append('name', name)
  for (const branch of probe.branches) params.append('branch', branch)
  if (probe.brandId != null) params.set('brand_id', String(probe.brandId))
  if (probe.lat != null && probe.lng != null) {
    params.set('lat', String(probe.lat))
    params.set('lng', String(probe.lng))
  }
  if (probe.exclude != null) params.set('exclude', String(probe.exclude))
  return request<SimilarPlace[]>(`/v1/admin/places/similar?${params}`)
}

/** "Still correct": an editor looked at the place and nothing needed changing. */
export const markPlaceChecked = (id: number) =>
  request<{ id: number; checked_at: string }>(`/v1/places/${id}/checked`, { method: 'POST' })
