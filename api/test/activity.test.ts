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
/** Rows an undo wrote: what `?undo_of=in.(...)` finds. */
let undos: { undo_of: number }[] = []
/** What the undo_activity function answers: a count, or a Postgres error. */
let rpc: { status: number; body: unknown } = { status: 200, body: 1 }
let rpcBodies: unknown[] = []

beforeEach(() => {
  asked = []
  activity = []
  undos = []
  rpc = { status: 200, body: 1 }
  rpcBodies = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    asked.push(url.pathname + decodeURIComponent(url.search))
    if (url.pathname === '/rest/v1/rpc/undo_activity') {
      rpcBodies.push(JSON.parse(String(init?.body)))
      return Response.json(rpc.body, { status: rpc.status })
    }
    if (url.pathname === '/rest/v1/activity' && url.searchParams.has('undo_of')) {
      return Response.json(undos)
    }
    const ats = url.searchParams.get('at')
    if (url.pathname === '/rest/v1/activity' && ats) {
      // The rest of each write: every row with one of these times, whatever the filter was.
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const matching = activity.filter((entry) => ats.slice(4, -1).split(',').includes(entry.at))
      return Response.json(matching.slice(offset, offset + Number(url.searchParams.get('limit'))))
    }
    if (url.pathname === '/rest/v1/activity') {
      const table = url.searchParams.get('table_name')?.slice(3)
      const limit = Number(url.searchParams.get('limit'))
      return Response.json(activity.filter((entry) => !table || entry.table_name === table).slice(0, limit))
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

  it('sends a write bigger than a page whole, and goes on after it', async () => {
    activity = [row(5, 'bulk'), row(4, 'bulk'), row(3, 'bulk'), row(2, 'bulk')]
    const { data } = (await (await get('?limit=2')).json()) as { data: { entries: { id: number }[]; next: number } }
    expect(data.entries.map((entry) => entry.id)).toEqual([5, 4, 3, 2])
    expect(data.next).toBe(2)
  })

  it('sends a deleted place with its photos and reviews on the Places tab too, so Undo brings back all of it', async () => {
    activity = [
      { ...row(9, 'gone', 4), table_name: 'reviews' },
      { ...row(8, 'gone', 4), table_name: 'place_images' },
      row(7, 'gone', 4),
      { ...row(6, 'other'), table_name: 'reviews' },
    ]
    const { data } = (await (await get('?table=places')).json()) as { data: { entries: { id: number }[] } }
    expect(data.entries.map((entry) => entry.id)).toEqual([9, 8, 7])
  })

  it('reads on past the 1000 rows PostgREST gives at once', async () => {
    activity = Array.from({ length: 1200 }, (_, index) => row(2000 - index, 'bulk'))
    const { data } = (await (await get('?limit=60')).json()) as { data: { entries: unknown[]; next: number } }
    expect(data.entries).toHaveLength(1200)
    expect(data.next).toBe(801)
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

describe('undone entries', () => {
  it('marks the rows an undo has reversed', async () => {
    activity = [row(3, 't3'), row(2, 't2')]
    undos = [{ undo_of: 2 }]
    const { data } = (await (await get()).json()) as { data: { entries: { id: number; undone: boolean }[] } }
    expect(data.entries.map((entry) => [entry.id, entry.undone])).toEqual([
      [3, false],
      [2, true],
    ])
    expect(asked.some((path) => path.includes('undo_of=in.(3,2)'))).toBe(true)
  })
})

describe('POST /v1/activity/undo', () => {
  const undo = (body: unknown, key = 'key') =>
    worker.fetch(
      new Request('https://api.test/v1/activity/undo', {
        method: 'POST',
        headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      env,
      ctx,
    )

  it('needs the key', async () => {
    expect((await undo({ ids: [1] }, 'wrong')).status).toBe(401)
    expect(rpcBodies).toHaveLength(0)
  })

  it('refuses no ids, or the same id twice, before the database', async () => {
    expect((await undo({ ids: [] })).status).toBe(400)
    expect((await undo({ ids: [1, 1] })).status).toBe(400)
    expect(rpcBodies).toHaveLength(0)
  })

  it('hands every id of the entry to the database function at once', async () => {
    rpc = { status: 200, body: 3 }
    const response = await undo({ ids: [9, 8, 7] })
    expect(response.status).toBe(200)
    expect(rpcBodies).toEqual([{ entry_ids: [9, 8, 7] }])
    expect(((await response.json()) as { data: { undone: number } }).data.undone).toBe(3)
  })

  it('passes on the function’s own refusals, in its words', async () => {
    rpc = { status: 400, body: { code: 'PM409', message: 'It was changed again afterwards - undo the newer change first' } }
    const refused = await undo({ ids: [5] })
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain('changed again')

    rpc = { status: 400, body: { code: 'PM404', message: 'That change is no longer in the log' } }
    expect((await undo({ ids: [5] })).status).toBe(404)
  })

  it('tells a thing still in use from one that cannot come back', async () => {
    const said = async (message: string) => {
      rpc = { status: 409, body: { code: '23503', message } }
      return ((await (await undo({ ids: [5] })).json()) as { error: { message: string } }).error.message
    }
    expect(await said('update or delete on table "categories" violates foreign key constraint "x" on table "places"')).toContain('places still use it')
    expect(await said('insert or update on table "place_images" violates foreign key constraint "x"')).toContain('has been deleted since')
  })

  it('explains a slug taken since, instead of a bare constraint error', async () => {
    rpc = { status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "places_slug_key"' } }
    const refused = await undo({ ids: [5] })
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain('web address')
  })
})
