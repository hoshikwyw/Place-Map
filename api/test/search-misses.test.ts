import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * Searches that found nothing (db/migrations/0015_search_misses.sql): which
 * empty answers are counted, that counting never breaks the answer, and the
 * dashboard's two routes.
 */

const env = {
  ADMIN_API_KEY: 'key',
  DEFAULT_LANG: 'en',
  SUPPORTED_LANGS: 'en,my',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'unused',
  IMAGEKIT_URL_ENDPOINT: 'https://ik.example/x',
} as Env

/** What the routes left to finish after answering. */
let deferred: Promise<unknown>[] = []
const ctx = {
  waitUntil(promise: Promise<unknown>) {
    deferred.push(promise)
  },
  passThroughOnException() {},
} as unknown as ExecutionContext

const PLACE = {
  id: 1,
  slug: 'tea-house',
  name: { en: 'Tea House' },
  branch: null,
  brand_id: null,
  brand: null,
  description: null,
  address: null,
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
}

let places: unknown[] = []
/** Set to answer by the query: what was asked for decides what is there. */
let placesFor: ((path: string) => unknown[]) | null = null
let misses: unknown[] = []
let rpcStatus = 200
let listed: unknown[] = []
let asked: { method: string; path: string; body: unknown }[] = []

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  })

beforeEach(() => {
  deferred = []
  places = []
  placesFor = null
  misses = []
  rpcStatus = 200
  listed = []
  asked = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined
    asked.push({ method: init?.method ?? 'GET', path: decodeURIComponent(url.pathname + url.search), body })
    if (url.pathname === '/rest/v1/rpc/record_search_miss') {
      misses.push(body)
      return rpcStatus === 200
        ? json(null)
        : json({ code: 'PGRST202', message: 'function not found' }, { status: rpcStatus })
    }
    if (url.pathname === '/rest/v1/places') {
      if (placesFor) return json(placesFor(decodeURIComponent(url.search)))
      return json(places, { headers: { 'Content-Range': `0-${Math.max(0, places.length - 1)}/${places.length}` } })
    }
    if (url.pathname === '/rest/v1/search_misses') {
      if (init?.method === 'PATCH') return json(listed)
      return json(listed, { headers: { 'Content-Range': `0-${Math.max(0, listed.length - 1)}/7` } })
    }
    if (url.pathname === '/rest/v1/categories' && url.searchParams.has('slug')) return json([{ id: 1 }])
    // Brands for brand-name matching, categories for the assistant's words.
    return json([])
  })
})

afterEach(() => vi.unstubAllGlobals())

const get = async (path: string, key?: string) => {
  const response = await worker.fetch(
    new Request(`https://api.test${path}`, { headers: key ? { 'X-API-Key': key } : {} }),
    env,
    ctx,
  )
  await Promise.all(deferred)
  return response
}

describe('/v1/search counts what finds nothing', () => {
  it('counts an empty first page, with the words as typed', async () => {
    const response = await get('/v1/search?q=Mohinga%20Stall')
    expect(response.status).toBe(200)
    expect(misses).toEqual([{ miss_term: 'Mohinga Stall', miss_via: 'search' }])
  })

  it('does not count a search that found something', async () => {
    places = [PLACE]
    await get('/v1/search?q=tea')
    expect(misses).toEqual([])
  })

  it('does not count a later page, nor a search narrowed by price or amenities', async () => {
    await get('/v1/search?q=tea&page=2')
    await get('/v1/search?q=tea&price=1')
    await get('/v1/search?q=tea&amenities=wifi')
    expect(misses).toEqual([])
  })

  it('does not count a search inside one category: it may be in another', async () => {
    await get('/v1/search?q=mohinga&category=cafes')
    expect(misses).toEqual([])
  })

  it('still answers when counting fails (before the migration has run)', async () => {
    rpcStatus = 404
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await get('/v1/search?q=nothing')
    expect(response.status).toBe(200)
    expect(misses).toHaveLength(1)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('/v1/assistant counts what it could not answer', () => {
  it('counts a question that found nothing', async () => {
    await get('/v1/assistant?q=mohinga')
    expect(misses).toEqual([{ miss_term: 'mohinga', miss_via: 'assistant' }])
  })

  it('does not count a question it answered', async () => {
    places = [PLACE]
    await get('/v1/assistant?q=tea')
    expect(misses).toEqual([])
  })

  it('does not count "open now": the hour may be all that is missing', async () => {
    await get('/v1/assistant?q=mohinga%20open%20now')
    expect(misses).toEqual([])
  })

  it('counts "mohinga near me" when others are near but nowhere sells mohinga', async () => {
    placesFor = (query) => (query.includes('mohinga') ? [] : [PLACE])
    await get('/v1/assistant?q=mohinga%20near%20me&lat=16.8&lng=96.15')
    expect(misses).toEqual([{ miss_term: 'mohinga', miss_via: 'assistant' }])
  })

  it('does not count it when there is one, only not near', async () => {
    // Near-me queries are cut to a box round the reader; the last look is not.
    placesFor = (query) => (query.includes('lat=') ? [] : [PLACE])
    await get('/v1/assistant?q=mohinga%20near%20me&lat=16.8&lng=96.15')
    expect(misses).toEqual([])
  })

  it('counts it once when nothing at all is near', async () => {
    await get('/v1/assistant?q=mohinga%20near%20me&lat=16.8&lng=96.15')
    expect(misses).toEqual([{ miss_term: 'mohinga', miss_via: 'assistant' }])
  })

  it('does not count "near me" alone: it names nothing', async () => {
    await get('/v1/assistant?q=near%20me&lat=16.8&lng=96.15')
    expect(misses).toEqual([])
  })

  it('does not count small talk', async () => {
    await get('/v1/assistant?q=hi%20there')
    expect(misses).toEqual([])
  })
})

describe('GET /v1/admin/search-misses', () => {
  it('needs the key', async () => {
    expect((await get('/v1/admin/search-misses', 'wrong')).status).toBe(401)
  })

  it('lists open terms, most asked first, with how many there are', async () => {
    listed = [{ term: 'mohinga', search_count: 3, assistant_count: 1, total: 4, first_at: 'a', last_at: 'b' }]
    const response = await get('/v1/admin/search-misses?limit=5', 'key')
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ data: { terms: listed, total: 7 } })
    const query = asked.find((request) => request.path.startsWith('/rest/v1/search_misses'))!.path
    expect(query).toContain('dismissed_at=is.null')
    expect(query).toContain('ignored=eq.false')
    expect(query).toContain('order=total.desc,last_at.desc')
    expect(query).toContain('limit=5')
  })

  it('keeps the limit within bounds', async () => {
    await get('/v1/admin/search-misses?limit=5000', 'key')
    expect(asked.at(-1)!.path).toContain('limit=100')
  })
})

describe('POST /v1/search-misses/dismiss', () => {
  const post = (body: unknown, key = 'key') =>
    worker.fetch(
      new Request('https://api.test/v1/search-misses/dismiss', {
        method: 'POST',
        headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      env,
      ctx,
    )

  it('needs the key', async () => {
    expect((await post({ terms: ['x'] }, 'wrong')).status).toBe(401)
  })

  it('marks terms dealt with', async () => {
    listed = [{ term: 'mohinga' }, { term: 'tea' }]
    const response = await post({ terms: ['mohinga', 'tea'] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { dismissed: 2 } })
    const patch = asked.find((request) => request.method === 'PATCH')!
    expect(patch.path).toContain('term=in.("mohinga","tea")')
    expect(patch.body).toHaveProperty('dismissed_at')
    expect(patch.body).not.toHaveProperty('ignored')
  })

  it('escapes quotes and backslashes, so a search typed in quotes can be cleared', async () => {
    await post({ terms: ['"tea house"', 'a\\b, c'] })
    const patch = asked.find((request) => request.method === 'PATCH')!
    expect(patch.path.replace(/\+/g, ' ')).toContain(String.raw`term=in.("\"tea house\"","a\\b, c")`)
  })

  it('ignores them for good when asked', async () => {
    await post({ terms: ['spam'], ignore: true })
    expect(asked.find((request) => request.method === 'PATCH')!.body).toEqual({ ignored: true })
  })

  it('refuses an empty list', async () => {
    expect((await post({ terms: [] })).status).toBe(400)
  })
})
