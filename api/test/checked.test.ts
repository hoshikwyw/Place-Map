import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * checked_at (db/migrations/0016_checked_at.sql): when an editor last
 * confirmed a place. Moved by saving the place's form, by "Still correct", and
 * by the bulk bar's "Mark checked" - and by nothing else.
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

let sent: { method: string; path: string; body: Record<string, unknown> | undefined }[] = []
/** PATCH answers: the first refuses when set, as PostgREST does for a column it does not know. */
let refuseColumn = false

beforeEach(() => {
  sent = []
  refuseColumn = false
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
    const method = init?.method ?? 'GET'
    sent.push({ method, path: decodeURIComponent(url.pathname + url.search), body })
    if (method === 'PATCH' && refuseColumn && body && 'checked_at' in body) {
      return Response.json({ code: 'PGRST204', message: "Could not find the 'checked_at' column" }, { status: 400 })
    }
    if (method === 'PATCH' && url.pathname === '/rest/v1/places') {
      // One place by id=eq., or the ticked ones by id=in.
      const single = url.searchParams.get('id')?.startsWith('eq.')
      return Response.json(single ? [{ id: 4, slug: 'tea-house', brand_id: null, checked_at: body?.checked_at }] : [{ id: 4 }, { id: 5 }])
    }
    if (url.pathname === '/rest/v1/places') return Response.json([{ slug: 'tea-house', brand_id: null }])
    return Response.json([])
  })
})
afterEach(() => vi.unstubAllGlobals())

const call = (method: string, path: string, body?: unknown, key = 'key') =>
  worker.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    ctx,
  )

const patches = () => sent.filter((request) => request.method === 'PATCH')
const recent = (value: unknown) => Math.abs(Date.now() - new Date(String(value)).getTime()) < 5000

describe('POST /v1/places/:id/checked', () => {
  it('needs the key', async () => {
    expect((await call('POST', '/v1/places/4/checked', undefined, 'wrong')).status).toBe(401)
  })

  it('moves only checked_at, to now', async () => {
    const response = await call('POST', '/v1/places/4/checked')
    expect(response.status).toBe(200)
    const [patch] = patches()
    expect(patch!.path).toContain('id=eq.4')
    expect(Object.keys(patch!.body!)).toEqual(['checked_at'])
    expect(recent(patch!.body!.checked_at)).toBe(true)
  })

  it('refuses an id that is not one', async () => {
    expect((await call('POST', '/v1/places/abc/checked')).status).toBe(400)
  })
})

describe('saving a place from its form', () => {
  it('counts as checking it', async () => {
    const response = await call('PATCH', '/v1/places/4', { phone: '09-1' })
    expect(response.status).toBe(200)
    const [patch] = patches()
    expect(patch!.body).toMatchObject({ phone: '09-1' })
    expect(recent(patch!.body!.checked_at)).toBe(true)
  })

  it('leaves it alone with ?checked=false: a tool changed it, nobody looked', async () => {
    expect((await call('PATCH', '/v1/places/4?checked=false', { brand_id: 7 })).status).toBe(200)
    expect(patches()[0]!.body).toEqual({ brand_id: 7 })
  })

  it('still saves when checked_at does not exist yet (0016 not run)', async () => {
    refuseColumn = true
    const response = await call('PATCH', '/v1/places/4', { phone: '09-1' })
    expect(response.status).toBe(200)
    expect(patches().map((patch) => Object.keys(patch.body!).sort())).toEqual([['checked_at', 'phone'], ['phone']])
  })
})

describe('the bulk bar', () => {
  it('"Mark checked" sets checked_at on every ticked place', async () => {
    const response = await call('PATCH', '/v1/places', { ids: [4, 5], changes: { checked: true } })
    expect(response.status).toBe(200)
    const [patch] = patches()
    expect(Object.keys(patch!.body!)).toEqual(['checked_at'])
    expect(patch!.path).toContain('id=in.(4,5)')
  })

  it('hiding places does not count as checking them', async () => {
    await call('PATCH', '/v1/places', { ids: [4], changes: { is_active: false } })
    expect(patches()[0]!.body).toEqual({ is_active: false })
  })

  it('refuses checked: false - there is no un-checking', async () => {
    expect((await call('PATCH', '/v1/places', { ids: [4], changes: { checked: false } })).status).toBe(400)
  })
})
