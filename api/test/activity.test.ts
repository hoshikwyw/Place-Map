import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * GET /v1/admin/activity - the log the dashboard shows. The rows themselves are
 * written by triggers (db/migrations/0013_activity.sql); this covers the read:
 * filters, paging that never splits one write, and the place attached to each.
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

const row = (id: number, at: string, placeId: number | null = null) => ({
  id,
  at,
  table_name: 'places',
  row_id: placeId ?? id,
  op: 'update',
  place_id: placeId,
  name: { en: `Place ${id}` },
  before: { is_active: true },
  after: { is_active: false },
})

let asked: string[] = []
let activity: ReturnType<typeof row>[] = []

beforeEach(() => {
  asked = []
  activity = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    asked.push(url.pathname + decodeURIComponent(url.search))
    if (url.pathname === '/rest/v1/activity') {
      const limit = Number(url.searchParams.get('limit'))
      return Response.json(activity.slice(0, limit))
    }
    if (url.pathname === '/rest/v1/places') {
      return Response.json([{ id: 4, slug: 'tea-house', name: { en: 'Tea House' }, branch: null }])
    }
    return Response.json([])
  })
})

afterEach(() => vi.unstubAllGlobals())

const get = (query = '', key = 'key') =>
  worker.fetch(new Request(`https://api.test/v1/admin/activity${query}`, { headers: { 'X-API-Key': key } }), env, ctx)

describe('GET /v1/admin/activity', () => {
  it('needs the key', async () => {
    expect((await get('', 'wrong')).status).toBe(401)
  })

  it('reads newest first, one more than a page', async () => {
    const response = await get('?limit=10')
    expect(response.status).toBe(200)
    const query = asked.find((path) => path.startsWith('/rest/v1/activity'))!
    expect(query).toContain('order=id.desc')
    expect(query).toContain('limit=11')
    expect(response.headers.get('Cache-Control')).toContain('no-store')
  })

  it('passes the filters on', async () => {
    await get('?place_id=4&table=reviews&before=120')
    const query = asked.find((path) => path.startsWith('/rest/v1/activity'))!
    expect(query).toContain('place_id=eq.4')
    expect(query).toContain('table_name=eq.reviews')
    expect(query).toContain('id=lt.120')
  })

  it('refuses a table it does not record, and a bad id', async () => {
    expect((await get('?table=users')).status).toBe(400)
    expect((await get('?before=abc')).status).toBe(400)
    expect((await get('?place_id=-1')).status).toBe(400)
  })

  it('says there is no next page when everything fit', async () => {
    activity = [row(3, 't3'), row(2, 't2')]
    const { data } = (await (await get('?limit=5')).json()) as { data: { entries: unknown[]; next: number | null } }
    expect(data.entries).toHaveLength(2)
    expect(data.next).toBeNull()
  })

  it('never ends a page halfway through one write', async () => {
    // Ids 8-6 are one bulk hide (same `at`); a page of 4 would cut it after 7.
    activity = [row(10, 't10'), row(9, 't9'), row(8, 'bulk'), row(7, 'bulk'), row(6, 'bulk'), row(5, 't5')]
    const { data } = (await (await get('?limit=4')).json()) as { data: { entries: { id: number }[]; next: number } }
    expect(data.entries.map((entry) => entry.id)).toEqual([10, 9])
    expect(data.next).toBe(9)
  })

  it('splits a write only when it alone is bigger than a page', async () => {
    activity = [row(5, 'bulk'), row(4, 'bulk'), row(3, 'bulk'), row(2, 'bulk')]
    const { data } = (await (await get('?limit=2')).json()) as { data: { entries: { id: number }[]; next: number } }
    expect(data.entries.map((entry) => entry.id)).toEqual([5, 4])
    expect(data.next).toBe(4)
  })

  it('attaches each place as it is now, and null for one since deleted', async () => {
    activity = [row(2, 't2', 4), row(1, 't1', 99)]
    const { data } = (await (await get()).json()) as {
      data: { entries: { id: number; place: { slug: string } | null }[] }
    }
    expect(data.entries[0]!.place?.slug).toBe('tea-house')
    expect(data.entries[1]!.place).toBeNull()
    expect(asked.some((path) => path.startsWith('/rest/v1/places') && path.includes('id=in.(4,99)'))).toBe(true)
  })

  it('does not look places up when no entry has one', async () => {
    activity = [{ ...row(1, 't1'), table_name: 'brands' }]
    await get()
    expect(asked.some((path) => path.startsWith('/rest/v1/places'))).toBe(false)
  })
})
