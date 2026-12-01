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
    expect(data.missing).toEqual({ photo: 2, map: 3, name: { en: 0, my: 4 } })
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
    for (const query of ['missing=hours', 'missing=name:fr', 'missing=name:', 'status=draft']) {
      expect((await get(`/v1/admin/places?${query}`)).status).toBe(400)
    }
  })
})
