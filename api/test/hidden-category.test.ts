import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * Hiding a category hides its places everywhere - not only from the lists,
 * but from every route that opens one place by id or slug: its page (which the
 * website, the app and the bot all use), its photos, its reviews, and posting a
 * review to it. Against a fake PostgREST: what matters is that each lookup asks
 * for an active category, and that "no row" comes back as a 404.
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

let asked: string[] = []
/** What the fake database answers a place lookup with: null is "no such live place". */
let placeRow: unknown = null

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  asked = []
  placeRow = null
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    asked.push(decodeURIComponent(url.pathname + url.search))
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object')
    if (url.pathname === '/rest/v1/places') return single ? json(placeRow) : json(placeRow ? [placeRow] : [])
    if (url.pathname === '/rest/v1/place_images' || url.pathname === '/rest/v1/reviews') return json([])
    throw new Error(`unexpected request to ${url.pathname}`)
  })
})

afterEach(() => vi.unstubAllGlobals())

const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://api.test${path}`, init), env, ctx)

const placeLookup = () => asked.find((q) => q.startsWith('/rest/v1/places')) ?? ''

describe('a place in a hidden category', () => {
  const routes: [string, () => Promise<Response>][] = [
    ['its page, by slug', () => call('/v1/places/a-cafe')],
    ['its page, by id (the bot)', () => call('/v1/places/12')],
    ['its photos', () => call('/v1/places/a-cafe/images')],
    ['its reviews', () => call('/v1/places/a-cafe/reviews')],
    [
      'a new review of it',
      () =>
        call('/v1/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ place_id: 12, rating: 5 }),
        }),
    ],
  ]

  for (const [what, request] of routes) {
    it(`is not found: ${what}`, async () => {
      const response = await request()
      expect(response.status).toBe(404)
      // Asked for an active place in an active category - the database's
      // empty answer is what makes it a 404.
      expect(placeLookup()).toContain('is_active=eq.true')
      expect(placeLookup()).toContain('category.is_active=eq.true')
      expect(placeLookup()).toContain('categories!inner')
    })
  }

  it('still opens photos of a live place', async () => {
    placeRow = { id: 12, category: { is_active: true } }
    const response = await call('/v1/places/a-cafe/images')
    expect(response.status).toBe(200)
  })
})
