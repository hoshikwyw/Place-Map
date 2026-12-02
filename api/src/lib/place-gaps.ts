import { STALE_DAYS, dateIn } from '@place-map/shared'
import type { Env } from '../types.js'
import { badRequest } from './errors.js'
import { placesTimeZone } from './time-zone.js'

/**
 * What the dashboard filters its places list by, beyond category and search:
 * hidden or live, and what a place is still missing. Shared by the list
 * (GET /v1/admin/places) and the overview's counts (GET /v1/admin/stats), so
 * a number on the overview is always exactly the length of the list it links to.
 */

/** `closed` is closed for now (0017_closure.sql): live, or hidden as well. */
export type PlaceStatus = 'live' | 'hidden' | 'closed'

/**
 * Something a place lacks: a photo, a map pin, opening hours, a phone number,
 * an address, the name in one of the supported languages - or an editor's
 * look in the last STALE_DAYS days ("stale", 0016_checked_at.sql).
 */
export type PlaceGap = 'photo' | 'map' | 'hours' | 'phone' | 'address' | 'stale' | `name:${string}`

const SIMPLE_GAPS = ['photo', 'map', 'hours', 'phone', 'address', 'stale'] as const

/** The columns a gap filter needs selected: "no photo" filters on the joined images. */
export const GAP_EMBED = 'images:place_images(storage_path, sort_order)'

export function parseStatus(raw: string | undefined): PlaceStatus | undefined {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'live' || raw === 'hidden' || raw === 'closed') return raw
  throw badRequest('status must be live, hidden or closed')
}

export function parseGap(env: Env, raw: string | undefined): PlaceGap | undefined {
  if (raw === undefined || raw === '') return undefined
  if ((SIMPLE_GAPS as readonly string[]).includes(raw)) return raw as PlaceGap
  const locale = /^name:([a-z]{2,3})$/.exec(raw)?.[1]
  if (locale && languages(env).includes(locale)) return `name:${locale}`
  throw badRequest(`missing must be ${SIMPLE_GAPS.join(', ')}, or name:<language> (${languages(env).join(', ')})`)
}

export function languages(env: Env): string[] {
  return env.SUPPORTED_LANGS.split(',').map((lang) => lang.trim()).filter(Boolean)
}

/** Places last checked before this are "stale". */
export function staleBefore(now = new Date()): string {
  return new Date(now.getTime() - STALE_DAYS * 86_400_000).toISOString()
}

/**
 * The filters, on any places query that selected GAP_EMBED (needed for
 * "photo"). Typed loosely on purpose: it is applied to both the list query and
 * the count-only ones, which supabase-js types differently.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyGapFilters<Q extends { eq: any; is: any; lt: any; not: any; or: any }>(
  env: Env,
  query: Q,
  status?: PlaceStatus,
  gap?: PlaceGap,
): Q {
  let q = query
  if (status === 'closed') {
    // A closure whose reopening day has come is over, though still stored.
    const today = dateIn(placesTimeZone(env), new Date())
    q = q.not('closure', 'is', null).or(`closure->>reopens_on.is.null,closure->>reopens_on.gt.${today}`)
  } else if (status) q = q.eq('is_active', status === 'live')
  if (gap === 'photo') q = q.is('images', null)
  else if (gap === 'map') q = q.is('lat', null)
  // The dashboard saves an emptied field as null, never as '' or {}.
  else if (gap === 'hours') q = q.is('opening_hours', null)
  else if (gap === 'phone') q = q.is('phone', null)
  else if (gap === 'address') q = q.is('address', null)
  else if (gap === 'stale') q = q.lt('checked_at', staleBefore())
  else if (gap) q = q.is(`name->>${gap.slice('name:'.length)}`, null)
  return q
}
