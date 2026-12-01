import type { Env } from '../types.js'
import { badRequest } from './errors.js'

/**
 * What the dashboard filters its places list by, beyond category and search:
 * hidden or live, and what a place is still missing. Shared by the list
 * (GET /v1/admin/places) and the overview's counts (GET /v1/admin/stats), so
 * a number on the overview is always exactly the length of the list it links to.
 */

export type PlaceStatus = 'live' | 'hidden'

/** A photo, a map pin, or the name in one of the supported languages. */
export type PlaceGap = 'photo' | 'map' | `name:${string}`

/** The columns a gap filter needs selected: "no photo" filters on the joined images. */
export const GAP_EMBED = 'images:place_images(storage_path, sort_order)'

export function parseStatus(raw: string | undefined): PlaceStatus | undefined {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'live' || raw === 'hidden') return raw
  throw badRequest('status must be live or hidden')
}

export function parseGap(env: Env, raw: string | undefined): PlaceGap | undefined {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'photo' || raw === 'map') return raw
  const locale = /^name:([a-z]{2,3})$/.exec(raw)?.[1]
  if (locale && languages(env).includes(locale)) return `name:${locale}`
  throw badRequest(`missing must be photo, map, or name:<language> (${languages(env).join(', ')})`)
}

export function languages(env: Env): string[] {
  return env.SUPPORTED_LANGS.split(',').map((lang) => lang.trim()).filter(Boolean)
}

/**
 * The filters, on any places query that selected GAP_EMBED (needed for
 * "photo"). Typed loosely on purpose: it is applied to both the list query and
 * the count-only ones, which supabase-js types differently.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyGapFilters<Q extends { eq: any; is: any }>(query: Q, status?: PlaceStatus, gap?: PlaceGap): Q {
  let q = query
  if (status) q = q.eq('is_active', status === 'live')
  if (gap === 'photo') q = q.is('images', null)
  else if (gap === 'map') q = q.is('lat', null)
  else if (gap) q = q.is(`name->>${gap.slice('name:'.length)}`, null)
  return q
}
