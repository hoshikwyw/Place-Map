import { z } from 'zod'

/**
 * Domain schemas shared by the API, the admin dashboard, the web app and the
 * native app. The API validates its input against these; the dashboard drives
 * its forms from the same objects, so a schema change is a build error
 * everywhere instead of a runtime surprise in one client.
 */

// ------------------------------------------------------------------ language

/** `{"en": "Cafes", "my": "ကော်ဖီဆိုင်များ"}` - at least one locale required. */
export const LocalizedTextSchema = z
  .record(z.string().min(2).max(8), z.string().min(1))
  .refine((v) => Object.keys(v).length > 0, 'at least one locale is required')

export type LocalizedText = z.infer<typeof LocalizedTextSchema>

// ------------------------------------------------------------- opening hours

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const TimeRangeSchema = z
  .tuple([z.string().regex(TIME, 'expected HH:MM'), z.string().regex(TIME, 'expected HH:MM')])
  .refine(([open, close]) => open < close, 'opening time must be before closing time')

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Weekday = (typeof WEEKDAYS)[number]

/**
 * `{"mon": [["09:00","18:00"]], "sun": []}`
 * Empty array means closed. Two ranges means a split shift.
 * A missing day is treated the same as closed.
 */
export const OpeningHoursSchema = z.object({
  mon: z.array(TimeRangeSchema),
  tue: z.array(TimeRangeSchema),
  wed: z.array(TimeRangeSchema),
  thu: z.array(TimeRangeSchema),
  fri: z.array(TimeRangeSchema),
  sat: z.array(TimeRangeSchema),
  sun: z.array(TimeRangeSchema),
}).partial()

export type OpeningHours = z.infer<typeof OpeningHoursSchema>

// ----------------------------------------------------------------- resources
// These describe what the API *returns*: name/description are already
// flattened to a single string for the requested language.

export const CategorySchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  name: z.string(),
  /** An emoji. Always set it: the Telegram bot can only show this one. */
  icon: z.string().nullable(),
  /** An uploaded icon, as a full URL. Clients prefer it over the emoji. */
  icon_image: z.string().nullable(),
})

export type Category = z.infer<typeof CategorySchema>

export const PlaceImageSchema = z.object({
  url: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
})

export type PlaceImage = z.infer<typeof PlaceImageSchema>

/**
 * The places people actually look for a business: its Facebook page first, in
 * much of the world. "other" is the escape hatch, so an unusual link is still
 * storable without a schema change.
 */
export const LINK_TYPES = [
  'website',
  'facebook',
  'instagram',
  'tiktok',
  'youtube',
  'telegram',
  'viber',
  'whatsapp',
  'x',
  'other',
] as const

export type LinkType = (typeof LINK_TYPES)[number]

/**
 * What to call each platform, spelled the way the platform spells itself.
 *
 * Not translated: a brand name is written the same in every language. Here
 * rather than in each client because deriving it from the slug gets the
 * capitals wrong - "Tiktok", "Youtube", "Whatsapp" - which is how the Telegram
 * bot had been writing them.
 *
 * `other` is the public wording. The dashboard calls it "Other", since there
 * it names a type in a dropdown rather than labelling a button.
 */
export const LINK_LABELS: Record<LinkType, string> = {
  website: 'Website',
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  telegram: 'Telegram',
  viber: 'Viber',
  whatsapp: 'WhatsApp',
  x: 'X',
  other: 'Link',
}

export const PlaceLinkSchema = z.object({
  type: z.enum(LINK_TYPES),
  /** Always absolute: a link that cannot be opened is worse than no link. */
  url: z.string().url().max(500),
  /** Shown instead of the platform's name. For "other", or a second account. */
  label: z.string().max(60).nullish(),
})

export type PlaceLink = z.infer<typeof PlaceLinkSchema>

export const LocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
})

export type Location = z.infer<typeof LocationSchema>

const EARTH_RADIUS_M = 6_371_000
const toRadians = (degrees: number) => (degrees * Math.PI) / 180

/**
 * Great-circle distance in metres, accurate to well under 1% at city scale.
 *
 * Shared because three clients measure the same thing: the API sorts "near
 * me", the website sorts a browse list, and the app will do the same. Three
 * copies of a haversine is three chances to get one subtly wrong.
 */
export function distanceMeters(a: Location, b: Location): number {
  const dLat = toRadians(b.lat - a.lat)
  const dLng = toRadians(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 0-5, to one decimal place. */
export const RATING_MIN = 0
export const RATING_MAX = 5

/**
 * What a visit costs. Two halves, because places know different things about
 * their own prices: every place can say roughly how expensive it is, far fewer
 * will keep an exact range up to date, and a range that goes stale is worse
 * than none. Either half may be missing.
 */
export const PRICE_LEVELS = [1, 2, 3] as const

export type PriceLevel = (typeof PRICE_LEVELS)[number]

/**
 * One currency for the whole directory - it covers one city. Sent with the
 * price anyway so a client formats what it is given instead of assuming.
 */
export const PRICE_CURRENCY = 'MMK'

export const PriceSchema = z.object({
  /** 1 cheap, 2 moderate, 3 expensive. Null when only a range is known. */
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(),
  /** Per person, in whole units of PRICE_CURRENCY. Null when not stated. */
  min: z.number().int().nonnegative().nullable(),
  max: z.number().int().nonnegative().nullable(),
  currency: z.literal(PRICE_CURRENCY),
})

export type Price = z.infer<typeof PriceSchema>

/**
 * The things people check before going somewhere.
 *
 * A row in the dashboard, like a category - not a list compiled into the
 * clients. Adding "Live music" should not need a deploy, and its Myanmar name
 * should live beside its English one rather than in whichever client happened
 * to hard-code it.
 *
 * A place stores slugs (see AmenitySlugSchema); this is what one resolves to.
 */
export const AmenitySchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  name: z.string(),
  /** Emoji, or null when the client draws its own icon for this slug. */
  icon: z.string().nullable(),
  /** Absolute URL of an uploaded icon, or null to fall back to the emoji. */
  icon_image: z.string().nullable(),
})

export type Amenity = z.infer<typeof AmenitySchema>

/**
 * The amenities to show for a place, in the order to show them.
 *
 * Three clients do this - the website, the bot and the app - and all three
 * need the same two decisions, which is why it is here rather than copied
 * three times:
 *
 * - **The catalog decides the order**, not the order a place happens to store
 *   its slugs in, so the same set never reads differently on two places.
 * - **A slug the catalog does not know is dropped.** A place keeps a slug
 *   after the amenity behind it is deleted or renamed; printing it raw would
 *   show somebody "outdoor_seating", which is an editing mistake leaking into
 *   a reader's screen.
 *
 * Takes a missing list as well as an empty one: a client can be newer than the
 * response it is reading, and a cached place from before the column existed
 * has no array at all.
 */
export function resolveAmenities(
  slugs: readonly string[] | null | undefined,
  catalog: readonly Amenity[],
): Amenity[] {
  if (!Array.isArray(slugs) || slugs.length === 0) return []

  const wanted = new Set(slugs)
  return catalog.filter((amenity) => wanted.has(amenity.slug))
}

/**
 * Lowercase with underscores. Underscores rather than hyphens because the
 * first nine were written that way and are already stored on places; a slug
 * is a reference, so changing its shape would orphan them.
 */
export const AmenitySlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9]+(_[a-z0-9]+)*$/, 'lowercase with single underscores')

/** The most any one place may carry, so a keyboard of chips stays readable. */
export const AMENITIES_PER_PLACE_MAX = 20

/**
 * The business a place is a branch of, as a place carries it: enough to name
 * it, show its logo and say how many locations it has. A place with no brand
 * carries null.
 */
export const BrandRefSchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  name: z.string(),
  /** Absolute URL of the brand's logo, or null. */
  logo: z.string().nullable(),
  /** Live branches, this one included - so "+2 more" is branch_count - 1. */
  branch_count: z.number().int().nonnegative(),
})

export type BrandRef = z.infer<typeof BrandRefSchema>

/**
 * A branch's full name: "Shwe Ba · Junction City", or just the name for a
 * place that is not a branch. Here rather than in each client so the web, the
 * bot and the app write it the same way.
 */
export function branchTitle(place: { name: string; branch: string | null }): string {
  return place.branch ? `${place.name} · ${place.branch}` : place.name
}

/** Closed for now, as read: the note in one language. May be over - see closure.ts. */
export const ClosureSchema = z.object({
  /** The first day it is open again, "2027-04-18". Null: not known yet. */
  reopens_on: z.string().nullable(),
  note: z.string().nullable(),
})

export type Closure = z.infer<typeof ClosureSchema>

/**
 * Everything a place and a list row share. A branch's description, website and
 * links fall back to its brand's when its own are empty, so these are what to
 * show, not necessarily what is stored on the row.
 */
const PlaceBaseSchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  category: CategorySchema,
  name: z.string(),
  /** The business this is one location of; null for an independent place. */
  brand: BrandRefSchema.nullable(),
  /** This location's own name - "Junction City" - or null. */
  branch: z.string().nullable(),
  description: z.string().nullable(),
  address: z.string().nullable(),
  location: LocationSchema.nullable(),
  phone: z.string().nullable(),
  /** The canonical site. The bot shows this one. */
  website: z.string().nullable(),
  /** Social profiles and anything else, in display order. */
  links: z.array(PlaceLinkSchema),
  opening_hours: OpeningHoursSchema.nullable(),
  /**
   * Set when it is shut for a while. Responses are cached, so this can outlive
   * its own `reopens_on`: the place is closed only while that date is null or
   * still to come, in the place's time zone.
   */
  closure: ClosureSchema.nullable(),
  /** Null when neither a level nor a range is known. */
  price: PriceSchema.nullable(),
  /** Slugs from the amenities catalog, in the order they were chosen. */
  amenities: z.array(z.string()),
  /** Average of published reviews, 0-5. Null when nobody has rated it. */
  rating: z.number().min(RATING_MIN).max(RATING_MAX).nullable(),
  /** How many ratings that average is built from. */
  rating_count: z.number().int().nonnegative(),
})

/** List rows carry the first image only - enough to render a card. */
export const PlaceSummarySchema = PlaceBaseSchema.extend({
  image: PlaceImageSchema.nullable(),
})

export type PlaceSummary = z.infer<typeof PlaceSummarySchema>

export const PlaceSchema = PlaceBaseSchema.extend({
  images: z.array(PlaceImageSchema),
  /**
   * The brand's other live branches, as list rows - empty for a place without
   * a brand, or the only branch of one. Capped (see the API), nearest-first is
   * the client's job since only it knows where the reader is.
   */
  branches: z.array(PlaceSummarySchema),
})

export type Place = z.infer<typeof PlaceSchema>

/**
 * A brand's own page: what every branch shares, and every live branch as a
 * list row. Unlike a place's `branches`, nothing is left out - this is the
 * one place all of them are listed.
 */
export const BrandSchema = BrandRefSchema.extend({
  description: z.string().nullable(),
  website: z.string().nullable(),
  links: z.array(PlaceLinkSchema),
  branches: z.array(PlaceSummarySchema),
})

export type Brand = z.infer<typeof BrandSchema>
