import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * The dashboard's inboxes, several rows at a time: PATCH and DELETE on
 * /v1/reviews and /v1/suggestions, and the admin lists that now carry the
 * place each row is about. Against a fake PostgREST.
 */

const env = {
  ADMIN_API_KEY: 'key',
  DEFAULT_LANG: 'en',
  SUPPORTED_LANGS: 'en,my',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'unused',
  IMAGEKIT_URL_ENDPOINT: 'https://ik.example/x',
  SITE_REVALIDATE_URL: 'https://site.test/api/revalidate',
  SITE_REVALIDATE_SECRET: 's',
} as Env

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext

let calls: { method: string; path: string; body?: unknown }[] = []
let revalidated = 0

beforeEach(() => {
  calls = []
  revalidated = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.href === env.SITE_REVALIDATE_URL) {
      revalidated += 1
      return new Response(null)
    }
    const method = init?.method ?? 'GET'
    calls.push({ method, path: decodeURIComponent(url.pathname + url.search), body: init?.body ? JSON.parse(String(init.body)) : undefined })
    // Whatever was asked for "exists", except id 99.
    const ids = /id=in\.\(([\d,]+)\)/.exec(decodeURIComponent(url.search))?.[1]?.split(',').map(Number) ?? []
    const rows = ids.filter((id) => id !== 99).map((id) => ({ id }))
    return new Response(JSON.stringify(method === 'GET' ? [] : rows), { headers: { 'Content-Type': 'application/json' } })
  })
})

afterEach(() => vi.unstubAllGlobals())

const send = (method: string, path: string, body?: unknown, key = 'key') =>
  worker.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    ctx,
  )

const written = () => calls.filter((call) => call.method !== 'GET')

describe('reviews, several at a time', () => {
  it('publishes in one update, and refreshes the places once', async () => {
    const response = await send('PATCH', '/v1/reviews', { ids: [4, 7, 99], is_published: true })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { updated: [4, 7] } })
    expect(written()).toEqual([{ method: 'PATCH', path: expect.stringContaining('/rest/v1/reviews?id=in.(4,7,99)'), body: { is_published: true } }])
    expect(revalidated).toBe(1)
  })

  it('deletes the ids in the query', async () => {
    const response = await send('DELETE', '/v1/reviews?ids=4,7')
    expect(await response.json()).toEqual({ data: { deleted: [4, 7] } })
    expect(written()[0]).toMatchObject({ method: 'DELETE', path: expect.stringContaining('id=in.(4,7)') })
  })

  it('refuses a bad id list before touching the database', async () => {
    for (const query of ['', '?ids=', '?ids=1,1', '?ids=1,x', '?ids=-3', `?ids=${Array.from({ length: 201 }, (_, i) => i + 1).join(',')}`]) {
      expect((await send('DELETE', `/v1/reviews${query}`)).status).toBe(400)
    }
    expect(written()).toHaveLength(0)
  })

  it('needs the key', async () => {
    expect((await send('PATCH', '/v1/reviews', { ids: [1], is_published: true }, 'nope')).status).toBe(401)
    expect((await send('DELETE', '/v1/reviews?ids=1', undefined, 'nope')).status).toBe(401)
    expect(written()).toHaveLength(0)
  })

  it('still takes a visitor review on POST, with no key', async () => {
    // The bulk routes share the path with the public "leave a review" form.
    const response = await worker.fetch(
      new Request('https://api.test/v1/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ place_id: 4, rating: 5 }),
      }),
      env,
      ctx,
    )
    expect(response.status).not.toBe(401)
  })
})

describe('suggestions, several at a time', () => {
  it('sets one status on all of them, with nothing public to refresh', async () => {
    const response = await send('PATCH', '/v1/suggestions', { ids: [4, 7], status: 'done' })
    expect(await response.json()).toEqual({ data: { updated: [4, 7] } })
    expect(written()[0]).toMatchObject({ body: { status: 'done' } })
    expect(revalidated).toBe(0)
  })

  it('refuses a status that does not exist', async () => {
    expect((await send('PATCH', '/v1/suggestions', { ids: [4], status: 'archived' })).status).toBe(400)
  })

  it('deletes the ids in the query', async () => {
    expect(await (await send('DELETE', '/v1/suggestions?ids=4,99')).json()).toEqual({ data: { deleted: [4] } })
  })
})

describe('the admin inbox lists', () => {
  it('bring each row with the place it is about', async () => {
    await send('GET', '/v1/admin/reviews')
    await send('GET', '/v1/admin/suggestions')
    for (const call of calls) {
      expect(call.path).toContain('place:places')
      expect(call.path).toContain('images:place_images')
    }
  })
})
