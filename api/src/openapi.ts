import { toJSONSchema, type z } from 'zod'
import {
  ACTIVITY_PAGE_MAX,
  ACTIVITY_TABLES,
  ASSISTANT_LIMIT_DEFAULT,
  ASSISTANT_LIMIT_MAX,
  AssistantResultSchema,
  AmenitySchema,
  CategorySchema,
  CreateAmenitySchema,
  CreateBrandSchema,
  CreateReviewSchema,
  CreateSuggestionSchema,
  CreateCategorySchema,
  CreatePlaceImageSchema,
  CreatePlaceSchema,
  ErrorResponseSchema,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  MetaSchema,
  PlaceImageSchema,
  PlaceSchema,
  PlaceSummarySchema,
  BrandSchema,
  BrandRefSchema,
  ReorderImagesSchema,
  UpdateAmenitySchema,
  UpdateBrandSchema,
  ReviewSchema,
  UpdateReviewSchema,
  BulkUpdateReviewsSchema,
  BulkUpdateSuggestionsSchema,
  UpdateSuggestionSchema,
  UpdateCategorySchema,
  UpdatePlaceSchema,
  BulkUpdatePlacesSchema,
  UndoActivitySchema,
  DismissSearchMissesSchema,
  SEARCH_MISSES_MAX,
  SIMILAR_MAX,
  BULK_PLACES_MAX,
  STALE_DAYS,
} from '@place-map/shared'
import type { Env } from './types.js'

/**
 * The OpenAPI 3.1 description of this API, served at /openapi.json and browsed
 * at /docs.
 *
 * Request and response schemas are generated from the same Zod objects the API
 * validates with (packages/shared), so the documentation cannot drift from the
 * behaviour. test/docs.test.ts also fails if a route is mounted without being
 * described here.
 */

type Json = Record<string, unknown>

/**
 * `input` for request bodies - a field with a default is optional to send.
 * `output` for responses - it is always present in what comes back.
 * Refinements (e.g. "lat and lng together") cannot be expressed in JSON Schema;
 * they are left out of the schema and written into the descriptions instead.
 */
function schema(source: z.ZodType, io: 'input' | 'output'): Json {
  const { $schema: _dialect, ...rest } = toJSONSchema(source, { io, unrepresentable: 'any' }) as Json
  return withoutSafeIntegerBounds(rest)
}

/**
 * Zod writes JavaScript's safe-integer limits onto every `.int()` as a minimum
 * and maximum. They are not real constraints, and Swagger UI picks the minimum
 * as the example value - so every id in the docs read -9007199254740991.
 */
function withoutSafeIntegerBounds<T>(node: T): T {
  if (Array.isArray(node)) return node.map(withoutSafeIntegerBounds) as T
  if (!node || typeof node !== 'object') return node

  const out: Json = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === 'minimum' && value === Number.MIN_SAFE_INTEGER) continue
    if (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) continue
    out[key] = withoutSafeIntegerBounds(value)
  }
  return out as T
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

const itemOf = (data: Json) => ({ type: 'object', required: ['data'], properties: { data } })

const listOf = (items: Json) => ({
  type: 'object',
  required: ['data', 'meta'],
  properties: { data: { type: 'array', items }, meta: ref('Meta') },
})

const json = (description: string, body: Json) => ({ description, content: { 'application/json': { schema: body } } })

const ERROR_TEXT: Record<string, string> = {
  '400': 'Invalid input. `error.message` says which field and why.',
  '401': 'Missing or wrong `X-API-Key`.',
  '404': 'No such resource.',
  '429': 'Too many suggestions from one address. Wait, then try again.',
  '500': 'Something failed on the server. The detail is logged, never returned.',
}

const errors = (...statuses: string[]) =>
  Object.fromEntries(statuses.map((status) => [status, json(ERROR_TEXT[status]!, ref('Error'))]))

function requestBody(name: string, example: Json, description?: string) {
  return {
    required: true,
    description,
    content: { 'application/json': { schema: ref(name), example } },
  }
}

// ---------------------------------------------------------------- raw rows
// The admin API returns database rows as stored: every translation, and
// inactive rows too. These have no Zod schema of their own.

const localized = { type: 'object', additionalProperties: { type: 'string' }, example: { en: 'Cafes', my: 'ကော်ဖီဆိုင်များ' } }
const nullable = (type: string) => ({ type: [type, 'null'] })

const CategoryRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    slug: { type: 'string' },
    name: localized,
    icon: nullable('string'),
    icon_image: { type: ['string', 'null'], description: 'Storage path of an uploaded icon, or null.' },
    sort_order: { type: 'integer' },
    is_active: { type: 'boolean' },
    created_at: { type: 'string', format: 'date-time' },
  },
}

const AmenityRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    slug: { type: 'string', description: 'Referenced by places.amenities as plain text.' },
    name: localized,
    icon: nullable('string'),
    icon_image: { type: ['string', 'null'], description: 'Storage path of an uploaded icon, or null.' },
    sort_order: { type: 'integer' },
    is_active: { type: 'boolean' },
    created_at: { type: 'string', format: 'date-time' },
  },
}

const ReviewRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    place_id: { type: 'integer' },
    rating: { type: 'integer', minimum: 1, maximum: 5 },
    comment: nullable('string'),
    author: { type: ['string', 'null'], description: 'A name somebody typed. There are no accounts behind it.' },
    is_published: { type: 'boolean', description: 'False until an editor approves it. Only published reviews count towards the rating.' },
    created_at: { type: 'string', format: 'date-time' },
  },
}

const SuggestionRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    kind: { type: 'string', enum: ['new_place', 'correction'] },
    place_id: { type: ['integer', 'null'], description: 'The place a correction is about; null once that place is deleted.' },
    name: nullable('string'),
    note: { type: 'string' },
    contact: nullable('string'),
    status: { type: 'string', enum: ['new', 'done', 'ignored'] },
    lang: nullable('string'),
    created_at: { type: 'string', format: 'date-time' },
  },
}

const BrandRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    slug: { type: 'string' },
    name: localized,
    description: { anyOf: [localized, { type: 'null' }] },
    logo: { type: ['string', 'null'], description: 'Storage path of an uploaded logo, or null.' },
    website: nullable('string'),
    links: { type: 'array', items: { type: 'object' } },
    is_active: { type: 'boolean' },
    branch_count: {
      type: 'integer',
      description: 'Admin list only: how many places point at this brand, hidden ones included.',
    },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
}

const PlaceRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    category_id: { type: 'integer' },
    slug: { type: 'string' },
    name: localized,
    brand_id: { type: ['integer', 'null'], description: 'The brand this place is a branch of.' },
    branch: { anyOf: [localized, { type: 'null' }], description: 'The branch’s own name, e.g. {"en": "Junction City"}.' },
    description: { anyOf: [localized, { type: 'null' }] },
    address: nullable('string'),
    lat: nullable('number'),
    lng: nullable('number'),
    phone: nullable('string'),
    website: nullable('string'),
    opening_hours: { type: ['object', 'null'], description: '`{"mon": [["09:00","18:00"]], "sun": []}`' },
    closure: {
      type: ['object', 'null'],
      description:
        'Closed for now: `{"reopens_on": "2027-04-18", "note": {"en": "Closed for Thingyan"}}`. Either may be null. Over, though still stored, once `reopens_on` has come.',
    },
    links: {
      type: 'array',
      description: 'Social profiles and other links, in display order.',
      items: {
        type: 'object',
        properties: { type: { type: 'string' }, url: { type: 'string' }, label: { type: ['string', 'null'] } },
      },
    },
    rating: { type: ['number', 'null'], description: '0-5, one decimal. Null when unrated.' },
    rating_count: { type: 'integer', description: 'How many ratings the average covers.' },
    is_active: { type: 'boolean' },
    sort_order: { type: 'integer' },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
    search_text: { type: 'string', description: 'Generated: every locale plus the address, for search.' },
    images: {
      type: 'array',
      description: 'Admin list only: storage paths of the place\'s photos, for thumbnails.',
      items: { type: 'object', properties: { storage_path: { type: 'string' }, sort_order: { type: 'integer' } } },
    },
  },
}

const ImageRow = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    place_id: { type: 'integer' },
    storage_path: { type: 'string' },
    telegram_file_id: nullable('string'),
    width: nullable('integer'),
    height: nullable('integer'),
    sort_order: { type: 'integer' },
  },
}

// -------------------------------------------------------------- parameters

function parameters(languages: string[]) {
  return {
    Lang: {
      name: 'lang',
      in: 'query',
      required: false,
      description:
        'Language for `name` and `description`. Wins over `Accept-Language`. ' +
        'An unsupported value falls back to the default rather than failing.',
      schema: { type: 'string', enum: languages },
    },
    Ids: {
      name: 'ids',
      in: 'query',
      required: false,
      description:
        'Comma-separated place ids, at most 60, returned in one response. What a saved list needs: the ids live on the reader own device, so the alternative is one request per place. Paging, price and amenities are ignored when this is given; places that are hidden or deleted are simply absent.',
      schema: { type: 'string', example: '12,7,3' },
    },
    Price: {
      name: 'price',
      in: 'query',
      required: false,
      description:
        'Comma-separated price levels to include, e.g. `1,2`. A place with no level set matches none of them.',
      schema: { type: 'string', example: '1,2' },
    },
    Amenities: {
      name: 'amenities',
      in: 'query',
      required: false,
      description:
        'Comma-separated amenity slugs. A place must have **all** of them, which is what a row of ticked boxes means. Slugs come from /v1/amenities.',
      schema: { type: 'string', example: 'wifi,parking' },
    },
    Page: {
      name: 'page',
      in: 'query',
      required: false,
      schema: { type: 'integer', minimum: 1, default: 1 },
    },
    Limit: {
      name: 'limit',
      in: 'query',
      required: false,
      description: `Rows per page. More than ${LIMIT_MAX} is a 400, not a silent clamp.`,
      schema: { type: 'integer', minimum: 1, maximum: LIMIT_MAX, default: LIMIT_DEFAULT },
    },
    IdOrSlug: {
      name: 'idOrSlug',
      in: 'path',
      required: true,
      description: 'Numeric id (`1`) or slug (`cafe-central`).',
      schema: { type: 'string' },
      example: 'cafe-central',
    },
    /**
     * Same template name as IdOrSlug on purpose: OpenAPI treats
     * /places/{idOrSlug} and /places/{id} as the same path and forbids
     * declaring both, so reads and writes share the path and each operation
     * says what it accepts.
     */
    PlaceId: {
      name: 'idOrSlug',
      in: 'path',
      required: true,
      description: 'Numeric place id. Writes do not accept a slug.',
      schema: { type: 'integer', minimum: 1 },
      example: 1,
    },
    CategorySlug: { name: 'slug', in: 'path', required: true, schema: { type: 'string' }, example: 'cafes' },
    Id: { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 }, example: 1 },
    ImageId: { name: 'imageId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
  }
}

const p = (name: string) => ({ $ref: `#/components/parameters/${name}` })

// ------------------------------------------------------------------- paths

const ADMIN = [{ ApiKey: [] }]

const paths = {
  '/v1/health': {
    get: {
      tags: ['Health'],
      operationId: 'health',
      summary: 'Worker and database status',
      description: 'Returns 503 when the Worker cannot reach Postgres - the right thing to point an uptime monitor at.',
      responses: {
        '200': json('Healthy.', ref('Health')),
        '503': json('The database is unreachable.', ref('Health')),
      },
    },
  },

  '/v1/categories': {
    get: {
      tags: ['Categories'],
      operationId: 'listCategories',
      summary: 'Active categories, in display order',
      parameters: [p('Lang')],
      responses: { '200': json('Categories.', listOf(ref('Category'))) },
    },
    post: {
      tags: ['Admin: categories'],
      operationId: 'createCategory',
      summary: 'Create a category',
      security: ADMIN,
      requestBody: requestBody('CreateCategory', {
        slug: 'bakeries',
        name: { en: 'Bakeries', my: 'မုန့်ဆိုင်များ' },
        icon: '🥐',
        sort_order: 60,
      }),
      responses: { '201': json('Created. Returns the raw row.', itemOf(ref('CategoryRow'))), ...errors('400', '401') },
    },
  },

  '/v1/amenities': {
    get: {
      tags: ['Amenities'],
      operationId: 'listAmenities',
      summary: 'Active amenities, in display order',
      description:
        'The catalog a place’s `amenities` slugs resolve against. Fetch once and keep it: a place carries slugs, not labels.',
      parameters: [p('Lang')],
      responses: { '200': json('Amenities.', listOf(ref('Amenity'))) },
    },
    post: {
      tags: ['Admin: amenities'],
      operationId: 'createAmenity',
      summary: 'Create an amenity',
      security: ADMIN,
      requestBody: requestBody('CreateAmenity', {
        slug: 'live_music',
        name: { en: 'Live music', my: 'တီးဝိုင်း' },
        icon: '🎸',
        sort_order: 100,
      }),
      responses: { '201': json('Created. Returns the raw row.', itemOf(ref('AmenityRow'))), ...errors('400', '401') },
    },
  },

  '/v1/amenities/{id}': {
    patch: {
      tags: ['Admin: amenities'],
      operationId: 'updateAmenity',
      summary: 'Update an amenity',
      description:
        'Send only the fields to change. Renaming the slug orphans every place that stored the old one.',
      security: ADMIN,
      parameters: [p('Id')],
      requestBody: requestBody('UpdateAmenity', { icon: '📶', sort_order: 5 }),
      responses: { '200': json('Updated row.', itemOf(ref('AmenityRow'))), ...errors('400', '401', '404') },
    },
    delete: {
      tags: ['Admin: amenities'],
      operationId: 'deleteAmenity',
      summary: 'Delete an amenity',
      description:
        'Always allowed: places store the slug as text, so nothing in the database refers to this row. Places that carry the slug simply render one chip fewer.',
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('The deleted row.', itemOf(ref('AmenityRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/brands': {
    get: {
      tags: ['Brands'],
      operationId: 'listBrands',
      summary: 'Live brands that have at least one live branch',
      description:
        'One page, alphabetical by slug. A brand whose branches are all hidden is left out - it would only lead to an empty brand page. Each carries its live branch count.',
      parameters: [p('Lang')],
      responses: { '200': json('Brands.', listOf(ref('BrandRef'))) },
    },
    post: {
      tags: ['Admin: brands'],
      operationId: 'createBrand',
      summary: 'Create a brand',
      description:
        'A business with more than one location. Its branches are ordinary places with `brand_id` set; a branch that leaves its own description, website or links empty shows the brand’s.',
      security: ADMIN,
      requestBody: requestBody('CreateBrand', {
        slug: 'shwe-ba',
        name: { en: 'Shwe Ba', my: 'ရွှေဘ' },
        description: { en: 'Tea shop with branches across Yangon.' },
        website: 'https://example.com',
        links: [{ type: 'facebook', url: 'https://facebook.com/shweba' }],
      }),
      responses: { '201': json('Created. Returns the raw row.', itemOf(ref('BrandRow'))), ...errors('400', '401') },
    },
  },

  // One path for the read and the writes, like places: OpenAPI treats
  // /brands/{slug} and /brands/{id} as the same path and forbids declaring both.
  '/v1/brands/{id}': {
    get: {
      tags: ['Brands'],
      operationId: 'getBrand',
      summary: 'A brand, with every live branch',
      description:
        'For a brand page. `{id}` is the brand **slug** here (the writes below take the numeric id). Branches are list rows, every live one - the place and its category both active. A hidden brand is a 404; its branches stay listed as independent places.',
      parameters: [
        { name: 'id', in: 'path', required: true, description: 'The brand slug.', schema: { type: 'string' }, example: 'shwe-ba' },
        p('Lang'),
      ],
      responses: { '200': json('The brand.', itemOf(ref('Brand'))), ...errors('404') },
    },
    patch: {
      tags: ['Admin: brands'],
      operationId: 'updateBrand',
      summary: 'Update a brand',
      description: 'Send only the fields to change. Every branch shows the change.',
      security: ADMIN,
      parameters: [p('Id')],
      requestBody: requestBody('UpdateBrand', { is_active: false }),
      responses: { '200': json('Updated row.', itemOf(ref('BrandRow'))), ...errors('400', '401', '404') },
    },
    delete: {
      tags: ['Admin: brands'],
      operationId: 'deleteBrand',
      summary: 'Delete a brand',
      description:
        'Refused with 400 while any place still points at it. Hiding it (`is_active: false`) instead takes the brand off every branch at once and keeps the branches listed.',
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('The deleted row.', itemOf(ref('BrandRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/admin/brands': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListBrands',
      summary: 'Every brand, raw, including inactive ones, with branch counts',
      security: ADMIN,
      responses: { '200': json('Raw rows.', { type: 'object', properties: { data: { type: 'array', items: ref('BrandRow') } } }), ...errors('401') },
    },
  },

  '/v1/admin/amenities': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListAmenities',
      summary: 'Every amenity, raw, including inactive ones',
      security: ADMIN,
      responses: { '200': json('Raw rows.', { type: 'object', properties: { data: { type: 'array', items: ref('AmenityRow') } } }), ...errors('401') },
    },
  },

  '/v1/categories/{slug}/places': {
    get: {
      tags: ['Categories'],
      operationId: 'listCategoryPlaces',
      summary: "A category's places, paginated",
      parameters: [p('CategorySlug'), p('Price'), p('Amenities'), p('Page'), p('Limit'), p('Lang')],
      responses: {
        '200': json('One page of places.', listOf(ref('PlaceSummary'))),
        ...errors('400', '404'),
      },
    },
  },

  '/v1/categories/{id}': {
    patch: {
      tags: ['Admin: categories'],
      operationId: 'updateCategory',
      summary: 'Update a category',
      description: 'Send only the fields to change. An empty body is a 400.',
      security: ADMIN,
      parameters: [p('Id')],
      requestBody: requestBody('UpdateCategory', { icon: '☕', sort_order: 5 }),
      responses: { '200': json('Updated row.', itemOf(ref('CategoryRow'))), ...errors('400', '401', '404') },
    },
    delete: {
      tags: ['Admin: categories'],
      operationId: 'deleteCategory',
      summary: 'Delete a category',
      description: 'Refused with a 400 while the category still holds places.',
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('The deleted row.', itemOf(ref('CategoryRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/places/{idOrSlug}': {
    get: {
      tags: ['Places'],
      operationId: 'getPlace',
      summary: 'One place, with all its images',
      parameters: [p('IdOrSlug'), p('Lang')],
      responses: { '200': json('The place.', itemOf(ref('Place'))), ...errors('404') },
    },
    patch: {
      tags: ['Admin: places'],
      operationId: 'updatePlace',
      summary: 'Update a place',
      description:
        'Send only the fields to change. An empty body is a 400. Also marks the place as checked (`checked_at`), unless `checked=false`.',
      security: ADMIN,
      parameters: [
        p('PlaceId'),
        { name: 'checked', in: 'query', required: false, description: '`false` leaves `checked_at` alone: for a change made without anyone looking the place over.', schema: { type: 'boolean', default: true } },
      ],
      requestBody: requestBody('UpdatePlace', { phone: '+959123456789' }),
      responses: { '200': json('Updated row.', itemOf(ref('PlaceRow'))), ...errors('400', '401', '404') },
    },
    delete: {
      tags: ['Admin: places'],
      operationId: 'deletePlace',
      summary: 'Delete a place',
      description: 'Its image rows go too. The image files stay on the CDN.',
      security: ADMIN,
      parameters: [p('PlaceId')],
      responses: { '200': json('The deleted row.', itemOf(ref('PlaceRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/places/{idOrSlug}/images': {
    get: {
      tags: ['Places'],
      operationId: 'listPlaceImages',
      summary: "A place's images, in display order",
      parameters: [p('IdOrSlug')],
      responses: { '200': json('Images.', listOf(ref('PlaceImage'))), ...errors('404') },
    },
    post: {
      tags: ['Admin: images'],
      operationId: 'addPlaceImage',
      summary: 'Record an image already uploaded to the CDN',
      description: 'The API never receives file bytes - upload to ImageKit first, then record the path here.',
      security: ADMIN,
      parameters: [p('PlaceId')],
      requestBody: requestBody('CreatePlaceImage', {
        storage_path: '/places/cafe-central/cafe-central-1.webp',
        width: 1200,
        height: 800,
      }),
      responses: { '201': json('Created.', itemOf(ref('ImageRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/search': {
    get: {
      tags: ['Search'],
      operationId: 'search',
      summary: 'Search places across every language',
      description: '"ကော်ဖီ" finds the Myanmar name and "coffee" the English description, without choosing a language.',
      parameters: [
        { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 100 }, example: 'coffee' },
        { name: 'category', in: 'query', required: false, description: 'Category slug to search within.', schema: { type: 'string' } },
        p('Page'),
        p('Limit'),
        p('Lang'),
        p('Price'),
        p('Amenities'),
      ],
      responses: { '200': json('Matching places.', listOf(ref('PlaceSummary'))), ...errors('400', '404') },
    },
  },

  '/v1/assistant': {
    get: {
      tags: ['Assistant'],
      operationId: 'assistant',
      summary: 'Answer a typed request like "cafe near me"',
      description: [
        'Reads a short message in English or Myanmar (Unicode or Zawgyi) by keyword matching - no AI - and returns matching places with a one-sentence reply in the requested language.',
        '',
        'Recognises a category by any of its names or common synonyms, "near me" (optionally "within 2 km"), and "open now". Anything else is searched for in names and descriptions.',
        '',
        'When the message asks for somewhere near but `lat`/`lng` are missing, `needs_location` is true and `places` is empty: ask for the location and send the same message again with it. With a location, results are sorted nearest first and carry `distance_m`.',
        '',
        'Never cached, and the location is not stored.',
      ].join('\n'),
      parameters: [
        { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 1, maxLength: 200 }, example: 'cafe near me' },
        { name: 'lat', in: 'query', required: false, description: 'Latitude of the person asking. Send with `lng`.', schema: { type: 'number', minimum: -90, maximum: 90 }, example: 16.7767 },
        { name: 'lng', in: 'query', required: false, description: 'Longitude of the person asking. Send with `lat`.', schema: { type: 'number', minimum: -180, maximum: 180 }, example: 96.1573 },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: ASSISTANT_LIMIT_MAX, default: ASSISTANT_LIMIT_DEFAULT } },
        p('Lang'),
      ],
      responses: { '200': json('The reply and the places.', itemOf(ref('AssistantResult'))), ...errors('400') },
    },
  },

  '/v1/places': {
    get: {
      tags: ['Places'],
      operationId: 'listPlaces',
      summary: 'Every active place, paginated',
      description: 'The unfiltered browse list, across all categories. Places in hidden categories are left out.',
      parameters: [p('Ids'), p('Price'), p('Amenities'), p('Page'), p('Limit'), p('Lang')],
      responses: { '200': json('One page of places.', listOf(ref('PlaceSummary'))), ...errors('400') },
    },
    post: {
      tags: ['Admin: places'],
      operationId: 'createPlace',
      summary: 'Create a place',
      description: '`lat` and `lng` must be given together. A duplicate slug is a 400.',
      security: ADMIN,
      requestBody: requestBody('CreatePlace', {
        category_id: 1,
        slug: 'green-tea-house',
        name: { en: 'Green Tea House', my: 'စိမ်းလန်း လက်ဖက်ရည်ဆိုင်' },
        description: { en: 'Quiet tea shop with a garden.', my: 'ဥယျာဉ်ပါရှိသော အေးချမ်းသည့် လက်ဖက်ရည်ဆိုင်။' },
        address: '7 Bogyoke Aung San Rd, Yangon',
        lat: 16.7784,
        lng: 96.152,
        phone: '+959112233445',
        website: 'https://example.com',
        links: [
          { type: 'facebook', url: 'https://facebook.com/greenteahouse' },
          { type: 'instagram', url: 'https://instagram.com/greenteahouse' },
        ],
        rating: 4.6,
        rating_count: 128,
        opening_hours: {
          mon: [['09:00', '21:00']],
          tue: [['09:00', '21:00']],
          wed: [['09:00', '21:00']],
          thu: [['09:00', '21:00']],
          fri: [['09:00', '22:00']],
          sat: [['10:00', '14:00'], ['16:00', '22:00']],
          sun: [],
        },
        sort_order: 10,
      }),
      responses: { '201': json('Created. Returns the raw row.', itemOf(ref('PlaceRow'))), ...errors('400', '401') },
    },
    patch: {
      tags: ['Admin: places'],
      operationId: 'bulkUpdatePlaces',
      summary: 'Apply one change to many places',
      description:
        'Show or hide, move to a category, set or clear the brand, close for now or reopen (`closure`, null to reopen), or mark as checked (`checked: true`, which sets `checked_at`), for up to ' + BULK_PLACES_MAX + ' places in one write. Clearing the brand clears the branch name too. Ids that match no place are reported as missing, not refused.',
      security: ADMIN,
      requestBody: requestBody('BulkUpdatePlaces', { ids: [4, 7, 12], changes: { is_active: false } }),
      responses: {
        '200': json(
          'What was changed.',
          itemOf({
            type: 'object',
            properties: {
              updated: { type: 'array', items: { type: 'integer' } },
              missing: { type: 'array', items: { type: 'integer' } },
            },
          }),
        ),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/places/{id}/checked': {
    post: {
      tags: ['Admin: places'],
      operationId: 'markPlaceChecked',
      summary: 'Mark a place as checked and still correct',
      description:
        'Sets `checked_at` to now and changes nothing else, so nothing public changes and the activity log records nothing. Saving the place with PATCH /v1/places/{id} counts as checking it too, as does `changes.checked` in a bulk update.',
      security: ADMIN,
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
      responses: {
        '200': json('When it was checked.', itemOf({ type: 'object', properties: { id: { type: 'integer' }, checked_at: { type: 'string', format: 'date-time' } } })),
        ...errors('400', '401', '404'),
      },
    },
  },

  '/v1/places/{id}/images/reorder': {
    patch: {
      tags: ['Admin: images'],
      operationId: 'reorderPlaceImages',
      summary: "Set a place's image order",
      description: 'List exactly the image ids the place owns, first to last. A partial or foreign list is a 400.',
      security: ADMIN,
      parameters: [p('Id')],
      requestBody: requestBody('ReorderImages', { image_ids: [3, 1, 2] }),
      responses: {
        '200': json('The new order.', itemOf({ type: 'object', properties: { image_ids: { type: 'array', items: { type: 'integer' } } } })),
        ...errors('400', '401', '404'),
      },
    },
  },

  '/v1/images/{imageId}': {
    delete: {
      tags: ['Admin: images'],
      operationId: 'deleteImage',
      summary: 'Remove an image record',
      description: 'The file stays on the CDN, so a mistake is recoverable.',
      security: ADMIN,
      parameters: [p('ImageId')],
      responses: { '200': json('Removed.', itemOf({ type: 'object', properties: { id: { type: 'integer' }, place_id: { type: 'integer' } } })), ...errors('401', '404') },
    },
  },

  '/v1/places/{idOrSlug}/reviews': {
    get: {
      tags: ['Places'],
      operationId: 'listPlaceReviews',
      summary: 'Published reviews for one place, newest first',
      description:
        'Only approved reviews, and the same set the place’s `rating` is computed from. Capped at 50 with no pager: a place here will not have enough reviews for a second page, and the newest are the ones worth reading.',
      parameters: [p('IdOrSlug')],
      responses: { '200': json('Reviews.', listOf(ref('Review'))), ...errors('404') },
    },
  },

  '/v1/reviews': {
    post: {
      tags: ['Reviews'],
      operationId: 'createReview',
      summary: 'Leave a rating, and optionally say why',
      description:
        'The second write with no API key, and the riskier one: a suggestion is a private message to an editor, a review is meant to be published under a name somebody typed. ' +
        'So nothing is published on arrival. The row is stored unpublished and an editor approves it; until then the place’s rating does not move. Rate limited to 3 an hour per address when the Worker has a KV cache bound, and the hidden `website` field is a honeypot - a filled one is answered as if accepted and dropped. ' +
        'The response is identical whether the review was stored, dropped as spam, or is one an editor will never approve.',
      requestBody: requestBody('CreateReview', {
        place_id: 12,
        rating: 5,
        comment: 'Good tea, opens early, and they know everyone by name.',
        author: 'Ma Thida',
        lang: 'en',
      }),
      responses: {
        '201': json('Received. Says nothing about the stored row.', {
          type: 'object',
          required: ['data'],
          properties: {
            data: { type: 'object', required: ['received'], properties: { received: { type: 'boolean', enum: [true] } } },
          },
        }),
        ...errors('400', '404', '429', '500'),
      },
    },
    patch: {
      tags: ['Admin: reviews'],
      operationId: 'bulkUpdateReviews',
      summary: 'Publish or hide several reviews',
      description: 'Each one moves its place rating, as a single change does. Ids that match no review are left out of the answer.',
      security: ADMIN,
      requestBody: requestBody('BulkUpdateReviews', { ids: [12, 7], is_published: true }),
      responses: { '200': json('The reviews changed.', itemOf({ type: 'object', properties: { updated: { type: 'array', items: { type: 'integer' } } } })), ...errors('400', '401') },
    },
    delete: {
      tags: ['Admin: reviews'],
      operationId: 'bulkDeleteReviews',
      summary: 'Delete several reviews',
      description: 'For clearing out spam. Hiding keeps the record instead.',
      security: ADMIN,
      parameters: [{
          name: 'ids',
          in: 'query',
          required: true,
          description: 'Comma-separated ids, at most 200.',
          schema: { type: 'string', example: '12,7,3' },
        }],
      responses: { '200': json('The reviews deleted.', itemOf({ type: 'object', properties: { deleted: { type: 'array', items: { type: 'integer' } } } })), ...errors('400', '401') },
    },
  },

  '/v1/reviews/{id}': {
    patch: {
      tags: ['Admin: reviews'],
      operationId: 'updateReview',
      summary: 'Publish a review, or hide it again',
      description:
        'The only thing an editor decides. The words are never editable: a review is what somebody wrote, and rewriting it would publish an editor’s opinion under a visitor’s name. ' +
        'Publishing recomputes the place’s rating, through a database trigger, and drops every cached copy of that place.',
      security: ADMIN,
      parameters: [p('Id')],
      requestBody: requestBody('UpdateReview', { is_published: true }),
      responses: { '200': json('Updated row.', itemOf(ref('ReviewRow'))), ...errors('400', '401', '404') },
    },
    delete: {
      tags: ['Admin: reviews'],
      operationId: 'deleteReview',
      summary: 'Delete a review',
      description: 'Hiding keeps the record of what was written and already judged; deleting does not.',
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('The deleted row.', itemOf(ref('ReviewRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/admin/reviews': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListReviews',
      summary: 'Every review, published or not, newest first',
      description: 'Capped at 200. Ask for `published=false` for the ones still waiting, which is what the dashboard opens on.',
      security: ADMIN,
      parameters: [
        {
          name: 'published',
          in: 'query',
          required: false,
          description: 'Only published, or only waiting. Omit for both.',
          schema: { type: 'boolean' },
        },
      ],
      responses: {
        '200': json('Raw rows.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: ref('ReviewRow') } } }),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/suggestions': {
    post: {
      tags: ['Suggestions'],
      operationId: 'createSuggestion',
      summary: 'Tell the directory about a missing place, or a wrong one',
      description:
        'The only write with no API key. It stores a row nobody can read back: there is no public GET here, so this cannot be used to publish anything — an editor reads it in the dashboard and acts, or does not. ' +
        'Rate limited to 5 an hour per address when the Worker has a KV cache bound. The `website` field is a honeypot that no person is shown: a request carrying one is answered as if it worked and dropped.',
      requestBody: requestBody('CreateSuggestion', {
        kind: 'new_place',
        name: 'Shwe Cafe',
        note: 'Corner of 35th and Merchant, opposite the clinic. Opens at six.',
        contact: 'optional@example.com',
        lang: 'en',
      }),
      responses: {
        '201': json('Received. Carries nothing about the stored row.', {
          type: 'object',
          required: ['data'],
          properties: {
            data: { type: 'object', required: ['received'], properties: { received: { type: 'boolean', enum: [true] } } },
          },
        }),
        ...errors('400', '429', '500'),
      },
    },
    patch: {
      tags: ['Admin: suggestions'],
      operationId: 'bulkUpdateSuggestions',
      summary: 'Set the status of several suggestions',
      security: ADMIN,
      requestBody: requestBody('BulkUpdateSuggestions', { ids: [4, 9], status: 'done' }),
      responses: { '200': json('The suggestions changed.', itemOf({ type: 'object', properties: { updated: { type: 'array', items: { type: 'integer' } } } })), ...errors('400', '401') },
    },
    delete: {
      tags: ['Admin: suggestions'],
      operationId: 'bulkDeleteSuggestions',
      summary: 'Delete several suggestions',
      description: 'Ignoring keeps the record instead.',
      security: ADMIN,
      parameters: [{
          name: 'ids',
          in: 'query',
          required: true,
          description: 'Comma-separated ids, at most 200.',
          schema: { type: 'string', example: '12,7,3' },
        }],
      responses: { '200': json('The suggestions deleted.', itemOf({ type: 'object', properties: { deleted: { type: 'array', items: { type: 'integer' } } } })), ...errors('400', '401') },
    },
  },

  '/v1/suggestions/{id}': {
    patch: {
      tags: ['Admin: suggestions'],
      operationId: 'updateSuggestion',
      summary: 'Mark a suggestion done or ignored',
      description: 'The status is all there is to change: the message itself is what somebody sent, and editing it would lose that.',
      security: ADMIN,
      parameters: [p('Id')],
      requestBody: requestBody('UpdateSuggestion', { status: 'done' }),
      responses: { '200': json('Updated row.', itemOf(ref('SuggestionRow'))), ...errors('400', '401', '404') },
    },
    delete: {
      tags: ['Admin: suggestions'],
      operationId: 'deleteSuggestion',
      summary: 'Delete a suggestion',
      description:
        'Rarely what you want: marking one ignored keeps the record of what was already considered, so the same suggestion is not reconsidered from scratch.',
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('The deleted row.', itemOf(ref('SuggestionRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/admin/suggestions': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListSuggestions',
      summary: 'Everything visitors have sent, unread first',
      description:
        'Newest first, capped at 200. There is no paging: a queue long enough to need a second page needs an afternoon. Ask for one status at a time; without `status` you get every suggestion ever sent, read ones included.',
      security: ADMIN,
      parameters: [
        {
          name: 'status',
          in: 'query',
          required: false,
          description: 'Only suggestions in this state. Omit for all of them.',
          schema: { type: 'string', enum: ['new', 'done', 'ignored'] },
        },
      ],
      responses: {
        '200': json('Raw rows.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: ref('SuggestionRow') } } }),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/admin/categories': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListCategories',
      summary: 'Every category, raw, including inactive ones',
      security: ADMIN,
      responses: { '200': json('Raw rows.', { type: 'object', properties: { data: { type: 'array', items: ref('CategoryRow') } } }), ...errors('401') },
    },
  },

  '/v1/admin/places': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListPlaces',
      summary: 'Every place, raw, including inactive ones',
      security: ADMIN,
      parameters: [
        { name: 'category_id', in: 'query', required: false, schema: { type: 'integer' } },
        { name: 'q', in: 'query', required: false, description: 'Search across every language.', schema: { type: 'string' } },
        { name: 'status', in: 'query', required: false, description: 'Only live, only hidden, or only places closed for now.', schema: { type: 'string', enum: ['live', 'hidden', 'closed'] } },
        {
          name: 'missing',
          in: 'query',
          required: false,
          description: 'Only places still missing something: `photo`, `map` (no pin), `hours`, `phone`, `address`, `name:<language>` (no name in that language), or `stale` - not checked by an editor for ' + STALE_DAYS + ' days, longest first.',
          schema: { type: 'string', example: 'name:my' },
        },
        p('Page'),
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      ],
      responses: { '200': json('Raw rows.', listOf(ref('PlaceRow'))), ...errors('400', '401') },
    },
  },

  '/v1/admin/places/ids': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminPlaceIds',
      summary: 'The ids of every place a list filter matches',
      description:
        'What the dashboard’s “Select all matching” ticks. Takes the filters of `/v1/admin/places` and answers in its order, at most ' + BULK_PLACES_MAX + ' - as many as one bulk change takes.',
      security: ADMIN,
      parameters: [
        { name: 'category_id', in: 'query', required: false, schema: { type: 'integer' } },
        { name: 'brand_id', in: 'query', required: false, schema: { type: 'integer' } },
        { name: 'q', in: 'query', required: false, schema: { type: 'string' } },
        { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['live', 'hidden', 'closed'] } },
        { name: 'missing', in: 'query', required: false, schema: { type: 'string', example: 'name:my' } },
      ],
      responses: { '200': json('The ids.', itemOf({ type: 'array', items: { type: 'integer' } })), ...errors('400', '401') },
    },
  },

  '/v1/admin/stats': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminStats',
      summary: 'The numbers on the dashboard overview',
      description:
        'Places in total, live and hidden; how many lack a photo, a map pin, opening hours, a phone number, an address or a name in each language; how many live places nobody has checked for ' + STALE_DAYS + ' days (null before migration 0016); places per category; brands; reviews waiting and unread suggestions. Each count uses the same filter as `/v1/admin/places`, so it matches the list it links to.',
      security: ADMIN,
      responses: {
        '200': json(
          'The counts.',
          itemOf({
            type: 'object',
            properties: {
              places: { type: 'object', properties: { total: { type: 'integer' }, live: { type: 'integer' }, hidden: { type: 'integer' } } },
              missing: {
                type: 'object',
                properties: {
                  photo: { type: 'integer' },
                  map: { type: 'integer' },
                  hours: { type: 'integer' },
                  phone: { type: 'integer' },
                  address: { type: 'integer' },
                  name: { type: 'object', additionalProperties: { type: 'integer' } },
                },
              },
              stale: { type: 'integer', nullable: true },
              categories: { type: 'array', items: { type: 'object' } },
              brands: { type: 'integer' },
              reviews_waiting: { type: 'integer' },
              suggestions_new: { type: 'integer' },
            },
          }),
        ),
        ...errors('401'),
      },
    },
  },

  '/v1/admin/activity': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminActivity',
      summary: 'What was changed, newest first',
      description:
        'One entry per changed row, recorded by the database itself: inserts, updates (only the columns that changed, before and after) and deletes (the whole row as it was) of places, brands, categories, amenities, photos, and the publishing, marking or deleting of reviews and suggestions. Entries of one write share `at`. A write is always given whole, with its rows in other tables, even when `table` or `limit` matched only part of it - so a page can be longer than `limit`. Pass its `next` as `before` for the page after.',
      security: ADMIN,
      parameters: [
        { name: 'place_id', in: 'query', required: false, description: 'One place’s history: the place, its photos, reviews and suggestions.', schema: { type: 'integer' } },
        { name: 'table', in: 'query', required: false, schema: { type: 'string', enum: [...ACTIVITY_TABLES] } },
        { name: 'before', in: 'query', required: false, description: 'Only entries older than this id: the previous page’s `next`.', schema: { type: 'integer' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: ACTIVITY_PAGE_MAX, default: 50 } },
      ],
      responses: {
        '200': json(
          'One page of the log.',
          itemOf({
            type: 'object',
            properties: {
              entries: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    at: { type: 'string', format: 'date-time' },
                    table_name: { type: 'string', enum: [...ACTIVITY_TABLES] },
                    row_id: { type: 'integer' },
                    op: { type: 'string', enum: ['insert', 'update', 'delete'] },
                    place_id: { type: 'integer', nullable: true },
                    name: { nullable: true, description: 'The row’s name when it happened.' },
                    before: { type: 'object', nullable: true },
                    after: { type: 'object', nullable: true },
                    place: { type: 'object', nullable: true, description: 'The place as it is now; null once deleted.' },
                  },
                },
              },
              next: { type: 'integer', nullable: true, description: 'Pass as `before` for the next page; null at the end.' },
            },
          }),
        ),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/activity/undo': {
    post: {
      tags: ['Admin: reads'],
      operationId: 'undoActivity',
      summary: 'Put back what one entry of the activity log changed',
      description:
        'Pass every row id of the entry (all rows sharing its `at`). Updates get their old values back, deleted rows are inserted again with their old ids (a deleted place comes back with its photos and reviews), and inserted rows are deleted - all in one transaction, or nothing. Refused with a message if any of the rows was changed again afterwards, or the entry was already undone. The undo is itself logged, so it can be undone too.',
      security: ADMIN,
      requestBody: requestBody('UndoActivity', { ids: [214, 213, 212] }),
      responses: {
        '200': json('How many rows were reversed.', itemOf({ type: 'object', properties: { undone: { type: 'integer' } } })),
        ...errors('400', '401', '404'),
      },
    },
  },

  '/v1/admin/search-misses': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminSearchMisses',
      summary: 'What people searched for and did not find',
      description:
        'Recorded when /v1/search finds nothing on its first page with no price or amenity filter, and when /v1/assistant answers with nothing (unless "open now" was asked). One entry per term, lower-cased and trimmed, counted by where it was asked; who asked is not kept. Most asked first; dismissed and ignored terms are left out. `total` is how many terms the list holds.',
      security: ADMIN,
      parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: SEARCH_MISSES_MAX, default: 20 } },
      ],
      responses: {
        '200': json(
          'The list.',
          itemOf({
            type: 'object',
            properties: {
              terms: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    term: { type: 'string' },
                    search_count: { type: 'integer', description: 'From the website’s and the app’s search.' },
                    assistant_count: { type: 'integer', description: 'From the website’s chat panel and the Telegram bot.' },
                    total: { type: 'integer' },
                    first_at: { type: 'string', format: 'date-time' },
                    last_at: { type: 'string', format: 'date-time' },
                  },
                },
              },
              total: { type: 'integer', description: 'How many terms the list holds.' },
            },
          }),
        ),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/search-misses/dismiss': {
    post: {
      tags: ['Admin: reads'],
      operationId: 'dismissSearchMisses',
      summary: 'Take searches off the missed list',
      description:
        'Without `ignore`, the terms are dealt with: missed again, they return with their counts started over. With `ignore: true` they never show again.',
      security: ADMIN,
      requestBody: requestBody('DismissSearchMisses', { terms: ['tea shop'], ignore: false }),
      responses: {
        '200': json('How many terms were taken off.', itemOf({ type: 'object', properties: { dismissed: { type: 'integer' } } })),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/admin/places/similar': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminSimilarPlaces',
      summary: 'Places that may be the one being entered',
      description:
        'The dashboard’s duplicate check. A place matches on the same or a similar name in any language (case, punctuation and small typos forgiven), on the same branch name of the same brand, or on a pin within 30 m. Branches of one brand sharing a name do not match on that alone. Hidden places are included. Strongest first, at most ' +
        SIMILAR_MAX +
        '.',
      security: ADMIN,
      parameters: [
        { name: 'name', in: 'query', required: false, description: 'A name being entered; repeat for each language.', schema: { type: 'array', items: { type: 'string' } }, style: 'form', explode: true },
        { name: 'branch', in: 'query', required: false, description: 'A branch name being entered; repeat for each language.', schema: { type: 'array', items: { type: 'string' } }, style: 'form', explode: true },
        { name: 'brand_id', in: 'query', required: false, schema: { type: 'integer' } },
        { name: 'lat', in: 'query', required: false, schema: { type: 'number' } },
        { name: 'lng', in: 'query', required: false, schema: { type: 'number' } },
        { name: 'exclude', in: 'query', required: false, description: 'The place being edited.', schema: { type: 'integer' } },
      ],
      responses: {
        '200': json('The likely duplicates.', {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'integer' },
                  slug: { type: 'string' },
                  name: { type: 'object' },
                  branch: { type: 'object', nullable: true },
                  is_active: { type: 'boolean' },
                  distance_m: { type: 'integer', nullable: true },
                  reasons: { type: 'array', items: { type: 'string', enum: ['same_name', 'similar_name', 'same_branch', 'nearby'] } },
                },
              },
            },
          },
        }),
        ...errors('400', '401'),
      },
    },
  },

  '/v1/admin/places/{id}': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminGetPlace',
      summary: 'One place, raw',
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('Raw row.', itemOf(ref('PlaceRow'))), ...errors('400', '401', '404') },
    },
  },

  '/v1/admin/places/{id}/images': {
    get: {
      tags: ['Admin: reads'],
      operationId: 'adminListPlaceImages',
      summary: "A place's image rows, raw",
      security: ADMIN,
      parameters: [p('Id')],
      responses: { '200': json('Raw rows.', { type: 'object', properties: { data: { type: 'array', items: ref('ImageRow') } } }), ...errors('400', '401') },
    },
  },
}

// -------------------------------------------------------------------- spec

let cached: { languages: string; spec: Json } | undefined

/**
 * Built once per Worker isolate and reused: schema generation is cheap, but not
 * free, and the Worker has 10 ms of CPU per request.
 */
export function openApiSpec(env: Env): Json {
  if (cached && cached.languages === env.SUPPORTED_LANGS) return cached.spec

  const languages = env.SUPPORTED_LANGS.split(',').map((s) => s.trim()).filter(Boolean)

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Place-Map API',
      version: '1.0.0',
      description: [
        'Public reads need nothing. Admin endpoints need the `X-API-Key` header - press **Authorize** and paste it once.',
        '',
        '**Admin requests change the real database.** There is no sandbox.',
        '',
        'Every list response is `{ data, meta }`, every single item `{ data }`, every error `{ error: { code, message } }`. ' +
          'Switch on `error.code`; `message` is for humans and will change.',
      ].join('\n'),
    },
    servers: [{ url: '/', description: 'This server' }],
    tags: [
      { name: 'Health' },
      { name: 'Categories' },
      { name: 'Places' },
      { name: 'Brands', description: 'Businesses with more than one location.' },
      { name: 'Search' },
      { name: 'Assistant', description: 'Keyword-based place finder for chat-style requests.' },
      { name: 'Admin: reads', description: 'Raw rows, including inactive ones.' },
      { name: 'Reviews', description: 'What visitors say. Held until an editor approves it.' },
      { name: 'Admin: reviews' },
      { name: 'Suggestions', description: 'What visitors send in. Write-only; never served back.' },
      { name: 'Admin: suggestions' },
      { name: 'Amenities' },
      { name: 'Admin: amenities' },
      { name: 'Admin: brands' },
      { name: 'Admin: categories' },
      { name: 'Admin: places' },
      { name: 'Admin: images' },
    ],
    paths,
    components: {
      securitySchemes: {
        ApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: "The Worker's ADMIN_API_KEY secret.",
        },
      },
      parameters: parameters(languages),
      schemas: {
        Category: schema(CategorySchema, 'output'),
        Amenity: schema(AmenitySchema, 'output'),
        Place: schema(PlaceSchema, 'output'),
        PlaceSummary: schema(PlaceSummarySchema, 'output'),
        Brand: schema(BrandSchema, 'output'),
        BrandRef: schema(BrandRefSchema, 'output'),
        PlaceImage: schema(PlaceImageSchema, 'output'),
        AssistantResult: schema(AssistantResultSchema, 'output'),
        Meta: schema(MetaSchema, 'output'),
        Error: schema(ErrorResponseSchema, 'output'),
        Health: {
          type: 'object',
          properties: {
            data: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['ok', 'degraded'] },
                database: { type: 'string', enum: ['ok', 'unreachable'] },
                latency_ms: { type: 'integer' },
              },
            },
          },
        },
        CreateReview: schema(CreateReviewSchema, 'input'),
        UpdateReview: schema(UpdateReviewSchema, 'input'),
        BulkUpdateReviews: schema(BulkUpdateReviewsSchema, 'input'),
        CreateSuggestion: schema(CreateSuggestionSchema, 'input'),
        UpdateSuggestion: schema(UpdateSuggestionSchema, 'input'),
        BulkUpdateSuggestions: schema(BulkUpdateSuggestionsSchema, 'input'),
        CreateAmenity: schema(CreateAmenitySchema, 'input'),
        UpdateAmenity: schema(UpdateAmenitySchema, 'input'),
        CreateBrand: schema(CreateBrandSchema, 'input'),
        UpdateBrand: schema(UpdateBrandSchema, 'input'),
        CreateCategory: schema(CreateCategorySchema, 'input'),
        UpdateCategory: schema(UpdateCategorySchema, 'input'),
        CreatePlace: schema(CreatePlaceSchema, 'input'),
        UpdatePlace: schema(UpdatePlaceSchema, 'input'),
        BulkUpdatePlaces: schema(BulkUpdatePlacesSchema, 'input'),
        UndoActivity: schema(UndoActivitySchema, 'input'),
        DismissSearchMisses: schema(DismissSearchMissesSchema, 'input'),
        CreatePlaceImage: schema(CreatePlaceImageSchema, 'input'),
        ReorderImages: schema(ReorderImagesSchema, 'input'),
        Review: schema(ReviewSchema, 'output'),
        ReviewRow,
        SuggestionRow,
        AmenityRow,
        BrandRow,
        CategoryRow,
        PlaceRow,
        ImageRow,
      },
    },
  }

  cached = { languages: env.SUPPORTED_LANGS, spec }
  return spec
}
