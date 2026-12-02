import { z } from 'zod'
import {
  AMENITIES_PER_PLACE_MAX,
  AmenitySlugSchema,
  LocalizedTextSchema,
  OpeningHoursSchema,
  PlaceLinkSchema,
} from './domain'
import { WriteClosureSchema } from './closure'

/**
 * Write payloads. The API validates against these and the admin dashboard
 * drives its forms from the same objects, so the two cannot drift: a field the
 * API would reject is a field the form will not submit.
 *
 * These describe the *database* shape (jsonb name, lat/lng columns), unlike the
 * read schemas which describe the flattened response.
 */

/** Lowercase, digits and single hyphens - it ends up in a public URL. */
export const SlugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and single hyphens only')

const nullableString = (max: number) => z.string().trim().max(max).nullish()

// ----------------------------------------------------------------- categories

/**
 * Defaults live on the create schemas only.
 *
 * `.partial()` makes a field optional but does **not** remove its default, so
 * deriving an update schema from a create schema would turn `PATCH {}` into a
 * write that silently resets every defaulted column. Update schemas are built
 * from these bare fields instead.
 */
const CategoryFields = z.object({
  slug: SlugSchema,
  name: LocalizedTextSchema,
  icon: z.string().max(16).nullish(),
  /** Storage path of an uploaded icon, as ImageKit returns it. */
  icon_image: z.string().max(500).nullish(),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
})

export const CreateCategorySchema = CategoryFields.extend({
  sort_order: z.number().int().default(0),
  is_active: z.boolean().default(true),
})

export type CreateCategory = z.infer<typeof CreateCategorySchema>

export const UpdateCategorySchema = CategoryFields.partial().refine(
  (value) => Object.keys(value).length > 0,
  'no fields to update',
)

export type UpdateCategory = z.infer<typeof UpdateCategorySchema>

// ------------------------------------------------------------------ amenities

const AmenityFields = z.object({
  slug: AmenitySlugSchema,
  name: LocalizedTextSchema,
  icon: nullableString(8),
  /** Storage path, not a URL: the API prefixes the CDN on the way out. */
  icon_image: nullableString(300),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
})

export const CreateAmenitySchema = AmenityFields.extend({
  sort_order: z.number().int().default(0),
  is_active: z.boolean().default(true),
})

export type CreateAmenity = z.infer<typeof CreateAmenitySchema>

export const UpdateAmenitySchema = AmenityFields.partial().refine(
  (value) => Object.keys(value).length > 0,
  'no fields to update',
)

export type UpdateAmenity = z.infer<typeof UpdateAmenitySchema>

// --------------------------------------------------------------------- brands

/**
 * A business with several locations. Holds what every branch shares; a branch
 * that leaves its own description, website or links empty shows these.
 */
const BrandFields = z.object({
  slug: SlugSchema,
  name: LocalizedTextSchema,
  description: LocalizedTextSchema.nullish(),
  /** Storage path of an uploaded logo, as ImageKit returns it. */
  logo: nullableString(500),
  website: z.string().trim().url().max(300).nullish(),
  /** Replaces the whole list; an empty array clears it. */
  links: z.array(PlaceLinkSchema).max(12).optional(),
  is_active: z.boolean().optional(),
})

export const CreateBrandSchema = BrandFields.extend({
  is_active: z.boolean().default(true),
})

export type CreateBrand = z.infer<typeof CreateBrandSchema>

export const UpdateBrandSchema = BrandFields.partial().refine(
  (value) => Object.keys(value).length > 0,
  'no fields to update',
)

export type UpdateBrand = z.infer<typeof UpdateBrandSchema>

// --------------------------------------------------------------------- places

const PlaceFields = z.object({
  category_id: z.number().int().positive(),
  slug: SlugSchema,
  name: LocalizedTextSchema,
  /** The brand this place is a branch of; null makes it independent again. */
  brand_id: z.number().int().positive().nullish(),
  /** This location's own name, e.g. {"en": "Junction City"}. */
  branch: LocalizedTextSchema.nullish(),
  description: LocalizedTextSchema.nullish(),
  address: nullableString(300),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  phone: nullableString(40),
  website: z.string().trim().url().max(300).nullish(),
  /** Replaces the whole list; an empty array clears it. */
  links: z.array(PlaceLinkSchema).max(12).optional(),
  opening_hours: OpeningHoursSchema.nullish(),
  /** Closed for now; null reopens it. */
  closure: WriteClosureSchema.nullish(),
  /** 1 cheap, 2 moderate, 3 expensive. */
  price_level: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullish(),
  /** Per person, whole units of PRICE_CURRENCY. Either end may stand alone. */
  price_min: z.number().int().nonnegative().max(100_000_000).nullish(),
  price_max: z.number().int().nonnegative().max(100_000_000).nullish(),
  /** Slugs from the amenities catalog. Replaces the whole list; [] clears it. */
  amenities: z.array(AmenitySlugSchema).max(AMENITIES_PER_PLACE_MAX).optional(),
  /**
   * Typed in by hand for now. Once reviews are public these are computed from
   * them and this field stops being something anyone sets.
   */
  rating: z.number().min(0).max(5).nullish(),
  rating_count: z.number().int().nonnegative().optional(),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
})

/**
 * Half a coordinate is worse than none: the API would report a location the map
 * cannot place, and the bot would offer a Map button pointing at the equator.
 */
const bothOrNeitherCoordinate = (value: { lat?: number | null; lng?: number | null }) =>
  (value.lat === null || value.lat === undefined) === (value.lng === null || value.lng === undefined)

/** A range that reads backwards is a typo, and it would render as one. */
const priceRangeInOrder = (value: { price_min?: number | null; price_max?: number | null }) =>
  value.price_min == null || value.price_max == null || value.price_min <= value.price_max

export const CreatePlaceSchema = PlaceFields.extend({
  sort_order: z.number().int().default(0),
  is_active: z.boolean().default(true),
})
  .refine(bothOrNeitherCoordinate, 'lat and lng must be given together')
  .refine(priceRangeInOrder, 'price_min must not be greater than price_max')

export type CreatePlace = z.infer<typeof CreatePlaceSchema>

export const UpdatePlaceSchema = PlaceFields.partial()
  .refine((value) => Object.keys(value).length > 0, 'no fields to update')
  .refine(bothOrNeitherCoordinate, 'lat and lng must be given together')
  .refine(priceRangeInOrder, 'price_min must not be greater than price_max')

export type UpdatePlace = z.infer<typeof UpdatePlaceSchema>

/**
 * The most places one bulk change touches. Their ids travel in one URL to the
 * database, so that the change is one statement - and one Undo; 500 of them
 * stay well inside what a URL may hold.
 */
export const BULK_PLACES_MAX = 500

/**
 * One change applied to several places at once - the dashboard's bulk bar.
 *
 * Only the fields that mean the same thing for every place picked: shown or
 * hidden, which category, which brand, closed for now. Anything that is a place's own (its
 * name, address, hours) is edited one at a time. Clearing the brand clears
 * the branch name too, as the single-place form does.
 */
export const BulkUpdatePlacesSchema = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1, 'pick at least one place')
    .max(BULK_PLACES_MAX, `at most ${BULK_PLACES_MAX} places at once`)
    .refine((ids) => new Set(ids).size === ids.length, 'a place is listed twice'),
  changes: z
    .object({
      is_active: z.boolean().optional(),
      category_id: z.number().int().positive().optional(),
      brand_id: z.number().int().positive().nullable().optional(),
      /** Closed for now, all until the same day with the same note; null reopens them. */
      closure: WriteClosureSchema.nullable().optional(),
      /** An editor looked at them and they are right: sets checked_at to now. */
      checked: z.literal(true).optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, 'no change given'),
})

export type BulkUpdatePlaces = z.infer<typeof BulkUpdatePlacesSchema>

// --------------------------------------------------------------------- images

/**
 * Registers an image that is *already* on the CDN. The API never receives file
 * bytes - resizing a photo costs far more than a Worker's 10 ms CPU budget, so
 * uploading is the CLI's job (Part 3) or the dashboard's server side (Part 5b),
 * and only the resulting path is recorded here.
 */
export const CreatePlaceImageSchema = z.object({
  storage_path: z.string().min(1).max(400),
  width: z.number().int().positive().nullish(),
  height: z.number().int().positive().nullish(),
  sort_order: z.number().int().default(0),
})

export type CreatePlaceImage = z.infer<typeof CreatePlaceImageSchema>

/** Whole-list reorder: the ids in the order they should appear. */
export const ReorderImagesSchema = z.object({
  image_ids: z.array(z.number().int().positive()).min(1).max(50),
})

export type ReorderImages = z.infer<typeof ReorderImagesSchema>
