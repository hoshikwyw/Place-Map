import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * The dashboard overview's numbers (GET /v1/admin/stats) and the list filters
 * they link to (GET /v1/admin/places?status=&missing=). Against a fake
 * PostgREST that answers every count with how many filters it was given, so a
 * test can tell which query produced which number.
 */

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

/** The count a query gets: decided by what it filters on, so every number is recognisable. */
function fakeCount(search: string): number {
  if (search.includes('images=is.null')) return 2
  if (search.includes('lat=is.null')) return 3
  if (search.includes('opening_hours=is.null')) return 8
  if (search.includes('phone=is.null')) return 9
  if (search.includes('address=is.null')) return 11
  if (search.includes('checked_at=lt.')) return 12
  if (search.includes('name->>my=is.null')) return 4
  if (search.includes('name->>en=is.null')) return 0
  if (search.includes('category_id=eq.1') && search.includes('is_active=eq.false')) return 1
  if (search.includes('category_id=eq.2') && search.includes('is_active=eq.false')) return 0
  if (search.includes('category_id=eq.1')) return 6
  if (search.includes('category_id=eq.2')) return 4
  if (search.includes('is_active=eq.false')) return 1
  if (search.includes('is_published=eq.false')) return 5
  if (search.includes('status=eq.new')) return 7
  return 10
}

beforeEach(() => {
  asked = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    const search = decodeURIComponent(url.search)
    asked.push(url.pathname + search)
    if (url.pathname === '/rest/v1/categories') {
      return Response.json([
        { id: 1, slug: 'cafes', name: { en: 'Cafes' }, icon: '☕', is_active: true },
        { id: 2, slug: 'bars', name: { en: 'Bars' }, icon: '🍸', is_active: false },
      ])
    }
    // Counts arrive in Content-Range; the list query wants rows too.
    const total = url.pathname === '/rest/v1/brands' ? 3 : fakeCount(search)
    return new Response('[]', { headers: { 'Content-Type': 'application/json', 'Content-Range': `*/${total}` } })
  })
})

afterEach(() => vi.unstubAllGlobals())

const get = (path: string, key = 'key') =>
  worker.fetch(new Request(`https://api.test${path}`, { headers: { 'X-API-Key': key } }), env, ctx)

describe('GET /v1/admin/stats', () => {
  it('needs the key', async () => {
    expect((await get('/v1/admin/stats', 'nope')).status).toBe(401)
  })

  it('counts the directory, its gaps, each category, and the inboxes', async () => {
    const response = await get('/v1/admin/stats')
    expect(response.status).toBe(200)
    const { data } = (await response.json()) as { data: Record<string, any> }

    expect(data.places).toEqual({ total: 10, live: 9, hidden: 1 })
    expect(data.missing).toEqual({ photo: 2, map: 3, hours: 8, phone: 9, address: 11, name: { en: 0, my: 4 } })
    expect(data.stale).toBe(12)
    expect(data.categories).toEqual([
      expect.objectContaining({ slug: 'cafes', places: 6, hidden: 1 }),
      expect.objectContaining({ slug: 'bars', places: 4, hidden: 0, is_active: false }),
    ])
    expect(data.brands).toBe(3)
    expect(data.reviews_waiting).toBe(5)
    expect(data.suggestions_new).toBe(7)
  })

  it('asks for counts only, never the rows', async () => {
    await get('/v1/admin/stats')
    // supabase-js sends a count-only request as HEAD; the fake sees it as a
    // plain fetch, so check none asked for every column.
    expect(asked.filter((q) => q.startsWith('/rest/v1/places')).every((q) => !q.includes('select=*'))).toBe(true)
  })
})

describe('GET /v1/admin/places filters', () => {
  it('lists the places a stat counted, with the same filter', async () => {
    await get('/v1/admin/places?missing=photo')
    await get('/v1/admin/places?missing=map&status=hidden')
    await get('/v1/admin/places?missing=name:my')
    expect(asked[0]).toContain('images=is.null')
    expect(asked[1]).toContain('lat=is.null')
    expect(asked[1]).toContain('is_active=eq.false')
    expect(asked[2]).toContain('name->>my=is.null')
  })

  it('refuses a filter it does not know, rather than ignoring it', async () => {
    for (const query of ['missing=wifi', 'missing=name:fr', 'missing=name:', 'status=draft']) {
      expect((await get(`/v1/admin/places?${query}`)).status).toBe(400)
    }
  })
})

describe('GET /v1/admin/places/ids', () => {
  const read = async (path: string) => {
    asked = []
    const response = await worker.fetch(new Request(`https://api.test${path}`, { headers: { 'X-API-Key': 'key' } }), env, ctx)
    return { response, query: new URL(asked.find((request) => request.startsWith('/rest/v1/places'))!, 'https://db.test').searchParams }
  }

  it('matches exactly what the list does, in its order, on every page at once', async () => {
    const filters = '?category_id=2&brand_id=7&q=tea&status=live&missing=stale'
    const list = await read(`/v1/admin/places${filters}&page=3`)
    const ids = await read(`/v1/admin/places/ids${filters}`)
    expect(ids.response.status).toBe(200)
    expect(ids.response.headers.get('Cache-Control')).toContain('no-store')
    const rest = (query: URLSearchParams) =>
      [...query].filter(([key]) => !['select', 'offset', 'limit', 'checked_at'].includes(key))
    expect(rest(ids.query)).toEqual(rest(list.query))
    expect(ids.query.get('checked_at')).toMatch(/^lt\./)
    expect(ids.query.get('offset')).toBe('0')
    expect(ids.query.get('limit')).toBe('500')
    expect(ids.query.get('select')).toMatch(/^id,/)
  })

  it('refuses a filter it does not know, rather than selecting everything', async () => {
    const response = await worker.fetch(
      new Request('https://api.test/v1/admin/places/ids?missing=wifi', { headers: { 'X-API-Key': 'key' } }), env, ctx)
    expect(response.status).toBe(400)
  })
})

describe('places nobody has checked lately', () => {
  it('counts only live ones, and lists them longest-unchecked first', async () => {
    await get('/v1/admin/stats')
    const stale = asked.find((q) => q.includes('checked_at=lt.'))!
    expect(stale).toContain('is_active=eq.true')
    // About STALE_DAYS (180) days back.
    const cutoff = new Date(/checked_at=lt\.([^&]+)/.exec(stale)![1]!)
    const days = (Date.now() - cutoff.getTime()) / 86_400_000
    expect(Math.round(days)).toBe(180)

    asked = []
    await get('/v1/admin/places?missing=stale&status=live')
    expect(asked[0]).toContain('checked_at=lt.')
    expect(asked[0]).toContain('order=checked_at.asc,sort_order.asc,id.asc')
  })

  it('still answers the overview when checked_at is not there yet', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      const search = decodeURIComponent(url.search)
      if (search.includes('checked_at')) return Response.json({ code: '42703', message: 'column does not exist' }, { status: 400 })
      if (url.pathname === '/rest/v1/categories') return Response.json([])
      return new Response('[]', { headers: { 'Content-Type': 'application/json', 'Content-Range': '*/1' } })
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await get('/v1/admin/stats')
    spy.mockRestore()
    expect(response.status).toBe(200)
    expect(((await response.json()) as { data: { stale: unknown } }).data.stale).toBeNull()
  })

  it('lists the new gaps with the same filters it counts', async () => {
    for (const [gap, filter] of [['hours', 'opening_hours=is.null'], ['phone', 'phone=is.null'], ['address', 'address=is.null']]) {
      asked = []
      await get(`/v1/admin/places?missing=${gap}`)
      expect(asked[0]).toContain(filter)
    }
  })
})
