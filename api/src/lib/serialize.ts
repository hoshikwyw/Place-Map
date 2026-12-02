import {
  PRICE_CURRENCY,
  PlaceLinkSchema,
  type Amenity,
  type Brand,
  type BrandRef,
  type Category,
  type Closure,
  type Place,
  type PlaceImage,
  type PlaceLink,
  type PlaceSummary,
} from '@place-map/shared'
import type { Env } from '../types.js'
import { pickText } from './lang.js'

/** Shape of a row as PostgREST returns it - jsonb still unresolved. */
type Row = Record<string, unknown>

export function imageUrl(env: Env, storagePath: string): string {
  const base = env.IMAGEKIT_URL_ENDPOINT.replace(/\/+$/, '')
  const path = String(storagePath).replace(/^\/+/, '')
  return `${base}/${path}`
}

function toImage(env: Env, row: Row): PlaceImage {
  return {
    url: imageUrl(env, String(row.storage_path)),
    width: (row.width as number | null) ?? null,
    height: (row.height as number | null) ?? null,
  }
}

/** PostgREST returns an embedded to-one relation as an object, but as an array
 *  in some shapes. Normalise both. */
function one(value: unknown): Row | null {
  if (Array.isArray(value)) return (value[0] as Row | undefined) ?? null
  if (value && typeof value === 'object') return value as Row
  return null
}

function sortedImages(row: Row): Row[] {
  const images = Array.isArray(row.images) ? (row.images as Row[]) : []
  return [...images].sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
}

export function toCategory(env: Env, row: Row, lang: string, fallback: string): Category {
  const image = row.icon_image as string | null | undefined
  return {
    id: Number(row.id),
    slug: String(row.slug),
    name: pickText(row.name, lang, fallback) ?? String(row.slug),
    icon: (row.icon as string | null) ?? null,
    // Stored as a path; clients need somewhere to fetch it from.
    icon_image: image ? imageUrl(env, image) : null,
  }
}

/**
 * The three price columns become one object, or nothing at all. A place with
 * neither a level nor an amount has no price to show, and `price: {level:
 * null, min: null, max: null}` would make every client check three fields to
 * learn that.
 */
function toPrice(row: Row): Place['price'] {
  const level = row.price_level == null ? null : Number(row.price_level)
  const min = row.price_min == null ? null : Number(row.price_min)
  const max = row.price_max == null ? null : Number(row.price_max)

  const valid = level === 1 || level === 2 || level === 3 ? level : null
  if (valid === null && min === null && max === null) return null

  return { level: valid, min, max, currency: PRICE_CURRENCY }
}

/** One row of the amenities catalog, resolved to the requested language. */
export function toAmenity(env: Env, row: Row, lang: string, fallback: string): Amenity {
  const image = row.icon_image as string | null | undefined
  return {
    id: Number(row.id),
    slug: String(row.slug),
    name: pickText(row.name, lang, fallback) ?? String(row.slug),
    icon: (row.icon as string | null) ?? null,
    // Stored as a path; clients need somewhere to fetch it from.
    icon_image: image ? imageUrl(env, image) : null,
  }
}

/** Stored as jsonb, so a hand-edited row could hold anything: keep the usable entries. */
function toLinks(value: unknown): PlaceLink[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const parsed = PlaceLinkSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

/**
 * "Closed for now", its note in the reader's language. Sent as stored, even
 * when the reopening day has come: responses are cached, so whether it is over
 * is for the client to ask at the moment it shows it (activeClosure).
 */
function toClosure(value: unknown, lang: string, fallback: string): Closure | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { reopens_on: reopens, note } = value as Row
  return { reopens_on: typeof reopens === 'string' ? reopens : null, note: pickText(note, lang, fallback) }
}

/**
 * How many live branches each brand has, keyed by brand id - see
 * lib/brands.ts, which counts them. A brand missing from the map counts as
 * one: the place being serialized is itself a live branch.
 */
export type BranchCounts = ReadonlyMap<number, number>

/**
 * The place's brand, or null. A hidden brand is treated as no brand at all:
 * hiding it takes its name and links off every branch, while the branches
 * themselves - real places people visit - stay listed.
 */
function brandOf(row: Row): Row | null {
  const brand = one(row.brand)
  return brand && brand.is_active !== false ? brand : null
}

function toBrandRef(env: Env, brand: Row, lang: string, fallback: string, counts?: BranchCounts): BrandRef {
  const id = Number(brand.id)
  const logo = brand.logo as string | null | undefined
  return {
    id,
    slug: String(brand.slug),
    name: pickText(brand.name, lang, fallback) ?? String(brand.slug),
    logo: logo ? imageUrl(env, logo) : null,
    branch_count: counts?.get(id) ?? 1,
  }
}

function base(env: Env, row: Row, lang: string, fallback: string, counts?: BranchCounts) {
  const category = one(row.category)
  const brand = brandOf(row)
  const lat = row.lat as number | null
  const lng = row.lng as number | null
  const links = toLinks(row.links)

  return {
    id: Number(row.id),
    slug: String(row.slug),
    category: category
      ? toCategory(env, category, lang, fallback)
      : { id: 0, slug: 'unknown', name: 'Unknown', icon: null, icon_image: null },
    name: pickText(row.name, lang, fallback) ?? String(row.slug),
    brand: brand ? toBrandRef(env, brand, lang, fallback, counts) : null,
    branch: pickText(row.branch, lang, fallback),
    // A branch's own description, website and links win; where it has none,
    // the brand's stand in. That is the point of a brand: the shared details
    // are typed once, and a branch overrides only what is different there.
    description: pickText(row.description, lang, fallback) ?? (brand ? pickText(brand.description, lang, fallback) : null),
    address: (row.address as string | null) ?? null,
    location: lat != null && lng != null ? { lat, lng } : null,
    phone: (row.phone as string | null) ?? null,
    website: (row.website as string | null) ?? (brand ? ((brand.website as string | null) ?? null) : null),
    links: links.length > 0 || !brand ? links : toLinks(brand.links),
    opening_hours: (row.opening_hours as Place['opening_hours']) ?? null,
    closure: toClosure(row.closure, lang, fallback),
    price: toPrice(row),
    // Slugs into the amenities catalog, which is fetched separately - so this
    // cannot check them, and does not try. Anything that is not a usable slug
    // is dropped; a slug whose amenity was deleted or hidden survives here and
    // is ignored by whichever client fails to resolve it.
    amenities: Array.isArray(row.amenities)
      ? (row.amenities as unknown[]).filter(
          (entry): entry is string => typeof entry === 'string' && entry.length > 0,
        )
      : [],
    // Postgres returns numeric as a string, to keep the exact decimal.
    rating: row.rating == null ? null : Number(row.rating),
    rating_count: Number(row.rating_count ?? 0),
  }
}

/** A brand as the brand list carries it: the reference, no branches. */
export function toBrandSummary(env: Env, row: Row, lang: string, fallback: string, counts: BranchCounts): BrandRef {
  return toBrandRef(env, row, lang, fallback, counts)
}

/**
 * A brand's own page. `branches` are already-serialized list rows, and the
 * count is simply how many there are: this list is every live branch.
 */
export function toBrand(env: Env, row: Row, lang: string, fallback: string, branches: PlaceSummary[]): Brand {
  return {
    ...toBrandRef(env, row, lang, fallback, new Map([[Number(row.id), branches.length]])),
    description: pickText(row.description, lang, fallback),
    website: (row.website as string | null) ?? null,
    links: toLinks(row.links),
    branches,
  }
}

/**
 * A full place. `branches` are its sister branches' rows, already fetched
 * (lib/brands.ts) - this only shapes them.
 */
export function toPlace(
  env: Env,
  row: Row,
  lang: string,
  fallback: string,
  counts?: BranchCounts,
  branches: Row[] = [],
): Place {
  return {
    ...base(env, row, lang, fallback, counts),
    images: sortedImages(row).map((image) => toImage(env, image)),
    branches: branches.map((branch) => toPlaceSummary(env, branch, lang, fallback, counts)),
  }
}

/** List rows carry only the first image - a card does not need the rest. */
export function toPlaceSummary(
  env: Env,
  row: Row,
  lang: string,
  fallback: string,
  counts?: BranchCounts,
): PlaceSummary {
  const first = sortedImages(row)[0]
  return {
    ...base(env, row, lang, fallback, counts),
    image: first ? toImage(env, first) : null,
  }
}
