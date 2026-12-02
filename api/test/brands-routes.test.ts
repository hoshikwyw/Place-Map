import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * The public brand page and brand-name search, against a fake PostgREST.
 * What matters is what the API asks the database for - only live branches,
 * only a live brand - and what it makes of the answer.
 */

const env = {
  ADMIN_API_KEY: 'k',
  DEFAULT_LANG: 'en',
  SUPPORTED_LANGS: 'en,my',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'unused',
  IMAGEKIT_URL_ENDPOINT: 'https://ik.example/x',
} as Env

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext

const BRAND = {
  id: 7,
  slug: 'shwe-ba',
  name: { en: 'Shwe Ba', my: 'ရွှေဘ' },
  description: { en: 'Tea shop.' },
  logo: 'brands/shwe-ba.webp',
  website: 'https://shweba.example',
  links: [],
  is_active: true,
}

const branchRow = (id: number, branch: string) => ({
  id,
  slug: `shwe-ba-${branch.toLowerCase()}`,
  name: { en: 'Shwe Ba' },
  branch: { en: branch },
  brand_id: 7,
  brand: BRAND,
  description: null,
  address: `${branch} Rd`,
  lat: 16.8,
  lng: 96.15,
  phone: null,
  website: null,
  links: [],
  opening_hours: null,
  rating: null,
  rating_count: 0,
  amenities: [],
  category: { id: 1, slug: 'cafes', name: { en: 'Cafes' }, icon: '☕', is_active: true },
  images: [],
})

let asked: string[] = []
let brandRows: unknown[] = [BRAND]
let placeRows: unknown[] = []

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  asked = []
  brandRows = [BRAND]
  placeRows = [branchRow(1, 'Junction'), branchRow(2, 'Sanchaung')]

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    asked.push(decodeURIComponent(url.pathname + url.search))
    // maybeSingle() asks for one object; a list query for an array.
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object')
    if (url.pathname === '/rest/v1/brands') return single ? json(brandRows[0] ?? null) : json(brandRows)
    if (url.pathname === '/rest/v1/places') return json(placeRows)
    // The assistant reads the category names to understand "cafes near me".
    if (url.pathname === '/rest/v1/categories') return json([])
    // An empty answer is counted as a missed search (0015_search_misses.sql).
    if (url.pathname === '/rest/v1/rpc/record_search_miss') return json(null)
    throw new Error(`unexpected request to ${url.pathname}`)
  })
})

afterEach(() => vi.unstubAllGlobals())

const get = (path: string) => worker.fetch(new Request(`https://api.test${path}`), env, ctx)

describe('GET /v1/brands/:slug', () => {
  it('returns the brand with every live branch, and counts them', async () => {
    const response = await get('/v1/brands/shwe-ba?lang=en')
    expect(response.status).toBe(200)

    const { data } = (await response.json()) as { data: Record<string, any> }
    expect(data).toMatchObject({
      slug: 'shwe-ba',
      name: 'Shwe Ba',
      logo: 'https://ik.example/x/brands/shwe-ba.webp',
      description: 'Tea shop.',
      branch_count: 2,
    })
    expect(data.branches.map((b: { branch: string }) => b.branch)).toEqual(['Junction', 'Sanchaung'])
    expect(data.branches[0].brand.branch_count).toBe(2)
  })

  it('asks only for a live brand, and only for its live branches', async () => {
    await get('/v1/brands/shwe-ba')
    expect(asked.find((q) => q.startsWith('/rest/v1/brands'))).toContain('is_active=eq.true')
    const places = asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''
    expect(places).toContain('brand_id=eq.7')
    expect(places).toContain('is_active=eq.true')
    expect(places).toContain('category.is_active=eq.true')
  })

  it('is a 404 for "_list", which is the cache key of the brand list', async () => {
    expect((await get('/v1/brands/_list?lang=en')).status).toBe(404)
  })

  it('is a 404 for a brand that is missing or hidden', async () => {
    brandRows = []
    expect((await get('/v1/brands/nope')).status).toBe(404)
  })
})

describe('GET /v1/brands', () => {
  it('lists brands with live branches, with their count, and leaves out the empty ones', async () => {
    brandRows = [BRAND, { ...BRAND, id: 8, slug: 'empty-brand', name: { en: 'Empty' } }]
    const response = await get('/v1/brands?lang=en')
    expect(response.status).toBe(200)

    const { data } = (await response.json()) as { data: { slug: string; branch_count: number }[] }
    expect(data).toEqual([expect.objectContaining({ slug: 'shwe-ba', branch_count: 2 })])
  })

  it('counts only live branches of live brands', async () => {
    await get('/v1/brands')
    expect(asked.find((q) => q.startsWith('/rest/v1/brands'))).toContain('is_active=eq.true')
    const places = asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''
    expect(places).toContain('is_active=eq.true')
    expect(places).toContain('category.is_active=eq.true')
  })
})

describe('search by brand name', () => {
  beforeEach(() => {
    placeRows = []
  })

  it('includes the branches of a brand whose name matches, in any language', async () => {
    brandRows = [{ id: 7, name: { en: 'Shwe Ba', my: 'ရွှေဘ' } }, { id: 8, name: { en: 'Other' } }]
    await get('/v1/search?q=ရွှေ')
    const places = asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''
    expect(places).toContain('brand_id.in.(7)')
    expect(places).toContain('search_text.ilike')
  })

  it('matches case-insensitively', async () => {
    brandRows = [{ id: 7, name: { en: 'Shwe Ba' } }]
    await get('/v1/search?q=shwe')
    expect(asked.find((q) => q.startsWith('/rest/v1/places'))).toContain('brand_id.in.(7)')
  })

  it('leaves out places in hidden categories, brand match or not', async () => {
    brandRows = [{ id: 7, name: { en: 'Shwe Ba' } }]
    await get('/v1/search?q=shwe')
    expect(asked.find((q) => q.startsWith('/rest/v1/places'))).toContain('category.is_active=eq.true')
  })

  it('treats a term of only quotes or spaces as empty, not as "match everything"', async () => {
    // Spaces alone are already refused by validation (400); quotes got through.
    for (const q of ['""', '" "']) {
      asked = []
      const response = await get(`/v1/search?q=${encodeURIComponent(q)}`)
      expect(response.status).toBe(200)
      expect(asked.some((path) => path.startsWith('/rest/v1/places'))).toBe(false)
    }
  })

  it('searches the text alone when no brand matches', async () => {
    brandRows = [{ id: 8, name: { en: 'Other' } }]
    await get('/v1/search?q=garden')
    const places = asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''
    expect(places).toContain('search_text.ilike')
    expect(places).not.toContain('brand_id.in')
  })
})

describe('the assistant (the bot’s typed search) by brand name', () => {
  beforeEach(() => {
    placeRows = []
  })

  it('matches each keyword in the place text or its brand name', async () => {
    brandRows = [{ id: 7, name: { en: 'Shwe Ba' } }]
    await get('/v1/assistant?q=shwe')
    const places = asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''
    expect(places).toContain('search_text.ilike."*shwe*",brand_id.in.(7)')
  })

  it('keeps one condition per keyword, so several keywords narrow together', async () => {
    brandRows = [{ id: 7, name: { en: 'Shwe Ba' } }]
    await get('/v1/assistant?q=shwe garden')
    const places = asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''
    expect(places.split('or=(').length - 1).toBe(2)
  })
})
