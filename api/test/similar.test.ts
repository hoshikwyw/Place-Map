import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findSimilar, nameSimilarity, normalise, type Candidate, type Probe } from '../src/lib/similar'
import worker from '../src/index'
import type { Env } from '../src/types'

/** "Already here?" - the duplicate check behind the dashboard's place form. */

const place = (id: number, over: Partial<Candidate> = {}): Candidate => ({
  id,
  slug: `place-${id}`,
  name: { en: `Place ${id}` },
  branch: null,
  brand_id: null,
  lat: null,
  lng: null,
  is_active: true,
  ...over,
})

const probe = (over: Partial<Probe> = {}): Probe => ({
  names: [],
  branches: [],
  brandId: null,
  lat: null,
  lng: null,
  exclude: null,
  ...over,
})

// Two points about 11 m apart in Yangon, and one about 1.1 km away.
const HERE = { lat: 16.8, lng: 96.15 }
const NEXT_DOOR = { lat: 16.8001, lng: 96.15 }
const ACROSS_TOWN = { lat: 16.81, lng: 96.15 }

describe('normalise', () => {
  it('folds case, punctuation, symbols and spaces', () => {
    expect(normalise('  Shwe Ba Tea-House! ')).toBe('shwe ba tea house')
    expect(normalise('Café & Bar')).toBe('café bar')
  })

  it('keeps Myanmar text whole, combining marks included', () => {
    expect(normalise('ရွှေဘ  လက်ဖက်ရည်ဆိုင်')).toBe('ရွှေဘ လက်ဖက်ရည်ဆိုင်')
  })
})

describe('nameSimilarity', () => {
  it('is 1 for the same name', () => {
    expect(nameSimilarity('tea house', 'tea house')).toBe(1)
  })

  it('forgives a typo', () => {
    expect(nameSimilarity('rangoon tea house', 'rangon tea house')).toBeGreaterThanOrEqual(0.6)
  })

  it('counts one name inside the other', () => {
    expect(nameSimilarity('rangoon tea house', 'rangoon tea house pansodan')).toBe(0.8)
  })

  it('does not count a tiny word inside a name', () => {
    expect(nameSimilarity('ba', 'shwe ba tea house')).toBeLessThan(0.6)
  })

  it('keeps different names apart', () => {
    expect(nameSimilarity('city park', 'tea house')).toBeLessThan(0.3)
  })
})

describe('findSimilar', () => {
  it('finds the same name in any language, whatever the case', () => {
    const found = findSimilar(probe({ names: ['', 'ရွှေဘ'] }), [place(1, { name: { en: 'Shwe Ba', my: 'ရွှေဘ' } })], 5)
    expect(found).toMatchObject([{ id: 1, reasons: ['same_name'], distance_m: null }])
  })

  it('finds a similar name, and says how far it is', () => {
    const found = findSimilar(
      probe({ names: ['Rangon Tea House'], ...ACROSS_TOWN }),
      [place(1, { name: { en: 'Rangoon Tea House' }, ...HERE })],
      5,
    )
    expect(found[0]?.reasons).toEqual(['similar_name'])
    expect(found[0]?.distance_m).toBeGreaterThan(1000)
  })

  it('finds anything a few metres away, whatever it is called', () => {
    const found = findSimilar(probe({ names: ['New Name'], ...HERE }), [place(1, NEXT_DOOR), place(2, ACROSS_TOWN)], 5)
    expect(found.map((match) => match.id)).toEqual([1])
    expect(found[0]?.reasons).toEqual(['nearby'])
    expect(found[0]?.distance_m).toBeLessThan(30)
  })

  it('does not flag another branch of the same brand for sharing its name', () => {
    const junction = place(1, { name: { en: 'Shwe Ba' }, brand_id: 7, branch: { en: 'Junction City' }, ...ACROSS_TOWN })
    const found = findSimilar(probe({ names: ['Shwe Ba'], brandId: 7, branches: ['Sanchaung'], ...HERE }), [junction], 5)
    expect(found).toEqual([])
  })

  it('does flag the same branch of the same brand', () => {
    const junction = place(1, { name: { en: 'Shwe Ba' }, brand_id: 7, branch: { en: 'Junction City' } })
    const found = findSimilar(probe({ names: ['Shwe Ba'], brandId: 7, branches: ['junction city'] }), [junction], 5)
    expect(found[0]?.reasons).toEqual(['same_branch', 'same_name'])
  })

  it('does flag a branch at the very same spot', () => {
    const junction = place(1, { name: { en: 'Shwe Ba' }, brand_id: 7, branch: { en: 'Junction City' }, ...NEXT_DOOR })
    const found = findSimilar(probe({ names: ['Shwe Ba'], brandId: 7, branches: ['Sanchaung'], ...HERE }), [junction], 5)
    expect(found[0]?.reasons).toEqual(['nearby'])
  })

  it('still flags a same-named place of another brand, or of none', () => {
    const found = findSimilar(probe({ names: ['Shwe Ba'], brandId: 7 }), [place(1, { name: { en: 'Shwe Ba' } })], 5)
    expect(found[0]?.reasons).toEqual(['same_name'])
  })

  it('leaves out the place being edited', () => {
    expect(findSimilar(probe({ names: ['Place 1'], exclude: 1 }), [place(1)], 5)).toEqual([])
  })

  it('puts the strongest first and stops at the limit', () => {
    const candidates = [
      place(1, { name: { en: 'Other' }, ...NEXT_DOOR }),
      place(2, { name: { en: 'Tea House' } }),
      place(3, { name: { en: 'Tea Houses' } }),
      place(4, { name: { en: 'Tea House' }, ...NEXT_DOOR }),
    ]
    const found = findSimilar(probe({ names: ['Tea House'], ...HERE }), candidates, 3)
    expect(found.map((match) => match.id)).toEqual([4, 2, 3])
  })
})

describe('GET /v1/admin/places/similar', () => {
  const env = {
    ADMIN_API_KEY: 'key',
    DEFAULT_LANG: 'en',
    SUPPORTED_LANGS: 'en,my',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'unused',
    IMAGEKIT_URL_ENDPOINT: 'https://ik.example/x',
  } as Env
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext
  let asked: string[] = []

  beforeEach(() => {
    asked = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      asked.push(decodeURIComponent(url.pathname + url.search))
      return Response.json([
        { ...place(4, { name: { en: 'Tea House' }, ...HERE }), is_active: false },
        place(5, { name: { en: 'City Park' } }),
      ])
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const get = (query: string, key = 'key') =>
    worker.fetch(new Request(`https://api.test/v1/admin/places/similar${query}`, { headers: { 'X-API-Key': key } }), env, ctx)

  it('needs the key', async () => {
    expect((await get('?name=x', 'wrong')).status).toBe(401)
  })

  it('answers with the matches, hidden places included', async () => {
    const response = await get(`?name=${encodeURIComponent('tea house')}&name=&lat=16.8001&lng=96.15`)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const { data } = (await response.json()) as { data: { id: number; is_active: boolean; reasons: string[] }[] }
    expect(data).toMatchObject([{ id: 4, is_active: false, reasons: ['same_name', 'nearby'] }])
    expect(asked[0]).toContain('select=id,slug,name,branch,brand_id,lat,lng,is_active')
  })

  it('asks nothing of the database with nothing to compare', async () => {
    const response = await get('?name=%20&lat=16.8')
    expect(await response.json()).toEqual({ data: [] })
    expect(asked).toEqual([])
  })

  it('refuses a coordinate that is not a number', async () => {
    expect((await get('?name=x&lat=north&lng=1')).status).toBe(400)
  })

  it('is not mistaken for a place id', async () => {
    expect((await get('?name=x')).status).toBe(200)
  })
})
