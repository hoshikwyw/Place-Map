import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLOSURE_NOTE_MAX,
  WriteClosureSchema,
  activeClosure,
  closureDay,
  placeOpenAt,
  type Closure,
  type Place,
} from '@place-map/shared'
import { formatPlace } from '../src/bot/format'
import { toPlace } from '../src/lib/serialize'
import worker from '../src/index'
import type { Env } from '../src/types'

/** "Closed for now" (db/migrations/0017_closure.sql): shut for a while, still listed. */

const TZ = 'Asia/Yangon'
const until = (reopens_on: string | null, note: string | null = null): Closure => ({ reopens_on, note })
const allDay = Object.fromEntries(
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [day, [['00:00', '23:59']]]),
) as Place['opening_hours']

const env = {
  ADMIN_API_KEY: 'key',
  DEFAULT_LANG: 'en',
  SUPPORTED_LANGS: 'en,my',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'unused',
  IMAGEKIT_URL_ENDPOINT: 'https://ik.example/x',
} as Env
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext

const row = (over: Record<string, unknown> = {}) => ({
  id: 4,
  slug: 'tea-house',
  name: { en: 'Tea House' },
  opening_hours: allDay,
  category: { id: 1, slug: 'cafes', name: { en: 'Cafes' }, icon: null },
  images: [],
  ...over,
})

describe('activeClosure', () => {
  // Midnight in Yangon is 17:30 UTC the day before.
  const lastMinute = new Date('2027-04-17T17:29:00Z')
  const firstMinute = new Date('2027-04-17T17:30:00Z')

  it('reopens by itself at midnight where the place is', () => {
    const closure = until('2027-04-18')
    expect(activeClosure(closure, lastMinute, TZ)).toBe(closure)
    expect(activeClosure(closure, firstMinute, TZ)).toBeNull()
  })

  it('stays closed with no date', () => {
    expect(activeClosure(until(null), firstMinute, TZ)).not.toBeNull()
  })

  it('is nothing for a place without one, or a copy saved before they existed', () => {
    expect(activeClosure(null, firstMinute, TZ)).toBeNull()
    expect(activeClosure(undefined, firstMinute, TZ)).toBeNull()
  })
})

describe('placeOpenAt', () => {
  const now = new Date('2027-04-14T05:00:00Z')

  it('puts a closure before the weekly hours', () => {
    const closure = until('2027-04-18')
    expect(placeOpenAt({ opening_hours: allDay, closure }, now, TZ)).toEqual({ open: false, closesAt: null, closure })
  })

  it('says closed even for a place with no hours', () => {
    expect(placeOpenAt({ opening_hours: null, closure: until(null) }, now, TZ)?.open).toBe(false)
  })

  it('goes by the hours once it is over', () => {
    expect(placeOpenAt({ opening_hours: allDay, closure: until('2027-04-14') }, now, TZ)).toEqual({
      open: true,
      closesAt: '23:59',
      closure: null,
    })
  })
})

describe('closureDay', () => {
  const now = new Date('2026-12-02T05:00:00Z')

  it('writes the day in each language', () => {
    expect(closureDay('2027-04-18', 'en', now)).toBe('18 Apr')
    expect(closureDay('2027-04-18', 'my', now)).toBe('ဧပြီ 18 ရက်')
  })

  it('adds the year when it could be mistaken for this one', () => {
    expect(closureDay('2027-12-10', 'en', now)).toBe('10 Dec 2027')
  })
})

describe('what may be written', () => {
  it('accepts a closure with neither a date nor a note', () => {
    expect(WriteClosureSchema.parse({})).toEqual({ reopens_on: null, note: null })
  })

  it('refuses a date that is not one', () => {
    for (const reopens_on of ['2027-02-31', '2027-13-01', '18/04/2027', '2027-4-8', '']) {
      expect(WriteClosureSchema.safeParse({ reopens_on }).success, reopens_on).toBe(false)
    }
  })

  it('refuses a note too long for a Telegram caption', () => {
    expect(WriteClosureSchema.safeParse({ note: { en: 'x'.repeat(CLOSURE_NOTE_MAX + 1) } }).success).toBe(false)
  })
})

describe('the public place', () => {
  it('carries the note in the reader’s language', () => {
    const closure = { reopens_on: '2027-04-18', note: { en: 'Thingyan', my: 'သင်္ကြန်' } }
    expect(toPlace(env, row({ closure }), 'my', 'en').closure).toEqual({ reopens_on: '2027-04-18', note: 'သင်္ကြန်' })
    expect(toPlace(env, row({ closure: { reopens_on: null, note: null } }), 'en', 'en').closure).toEqual(until(null))
  })

  it('is null when there is none, or the column does not exist yet', () => {
    expect(toPlace(env, row({ closure: null }), 'en', 'en').closure).toBeNull()
    expect(toPlace(env, row(), 'en', 'en').closure).toBeNull()
  })
})

describe('the bot’s place card', () => {
  const card = (closure: Closure | null, lang = 'en') =>
    formatPlace({ ...toPlace(env, row(), 'en', 'en'), closure }, lang)

  it('says closed, until when and why, with the note escaped', () => {
    const text = card(until('2999-04-18', 'Roof <repairs>'))
    expect(text).toContain('🚧 <b>Temporarily closed</b> · Reopens 18 Apr 2999\nRoof &lt;repairs&gt;')
    expect(card(until(null), 'my')).toContain('<b>ယာယီပိတ်ထားသည်</b>')
  })

  it('says nothing once it is over', () => {
    expect(card(until('2020-04-18', 'Old'))).not.toContain('🚧')
    expect(card(null)).not.toContain('🚧')
  })
})

describe('over HTTP', () => {
  let sent: { method: string; path: string; body: Record<string, unknown> | undefined }[] = []
  let unknownColumns: string[] = []
  let rows: unknown[] = []

  beforeEach(() => {
    sent = []
    unknownColumns = []
    rows = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      sent.push({ method, path: decodeURIComponent(url.pathname + url.search), body })
      if (method === 'PATCH' || method === 'POST') {
        const unknown = unknownColumns.find((column) => body && column in body)
        if (unknown) {
          const message = `Could not find the '${unknown}' column of 'places' in the schema cache`
          return Response.json({ code: 'PGRST204', message }, { status: 400 })
        }
        const saved = { id: 4, slug: 'tea-house', brand_id: null }
        return Response.json(method === 'POST' ? saved : [saved])
      }
      if (url.pathname === '/rest/v1/categories') {
        return Response.json([{ id: 1, slug: 'cafes', name: { en: 'Cafes' }, icon: null }])
      }
      return Response.json(url.pathname === '/rest/v1/places' ? rows : [], { headers: { 'Content-Range': '*/0' } })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const call = (method: string, path: string, body?: unknown) =>
    worker.fetch(
      new Request(`https://api.test${path}`, {
        method,
        headers: { 'X-API-Key': 'key', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      ctx,
    )
  const writes = () => sent.filter((request) => request.method !== 'GET')

  it('closes and reopens a place', async () => {
    const closure = { reopens_on: '2027-04-18', note: { en: 'Thingyan' } }
    expect((await call('PATCH', '/v1/places/4', { closure })).status).toBe(200)
    expect((await call('PATCH', '/v1/places/4', { closure: null })).status).toBe(200)
    expect(writes().map((write) => write.body!.closure)).toEqual([closure, null])
  })

  it('closes and reopens many at once, counting none as checked', async () => {
    const closure = { reopens_on: '2027-04-18', note: { en: 'Thingyan' } }
    expect((await call('PATCH', '/v1/places', { ids: [4, 5], changes: { closure } })).status).toBe(200)
    expect((await call('PATCH', '/v1/places', { ids: [4, 5], changes: { closure: null } })).status).toBe(200)
    expect(writes().map((write) => write.body)).toEqual([{ closure }, { closure: null }])
    expect(writes()[0]!.path).toContain('id=in.(4,5)')
    expect((await call('PATCH', '/v1/places', { ids: [4], changes: { closure: { reopens_on: '2027-02-31' } } })).status).toBe(400)
  })

  it('says which migration is missing when closing many', async () => {
    unknownColumns = ['closure']
    const response = await call('PATCH', '/v1/places', { ids: [4], changes: { closure: { reopens_on: null, note: null } } })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('0017_closure.sql')
  })

  it('leaves the closure alone when a save does not mention it', async () => {
    await call('PATCH', '/v1/places/4', { phone: '09-1' })
    expect(writes()[0]!.body).not.toHaveProperty('closure')
  })

  it('still saves and creates places before 0016 and 0017 have run', async () => {
    unknownColumns = ['closure', 'checked_at']
    expect((await call('PATCH', '/v1/places/4', { phone: '09-1', closure: null })).status).toBe(200)
    expect(writes().at(-1)!.body).toEqual({ phone: '09-1' })
    const created = await call('POST', '/v1/places', { category_id: 1, slug: 'new', name: { en: 'New' }, closure: null })
    expect(created.status).toBe(201)
    expect(writes().at(-1)!.body).not.toHaveProperty('closure')
  })

  it('does not pretend to close a place it cannot', async () => {
    unknownColumns = ['closure']
    const response = await call('PATCH', '/v1/places/4', { closure: { reopens_on: null, note: null } })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('0017_closure.sql')
  })

  it('lists the ones closed right now, leaving out those that have reopened', async () => {
    expect((await call('GET', '/v1/admin/places?status=closed')).status).toBe(200)
    const asked = sent.find((request) => request.path.startsWith('/rest/v1/places'))!.path
    expect(asked).toContain('closure=not.is.null')
    expect(asked).toMatch(/or=\(closure->>reopens_on\.is\.null,closure->>reopens_on\.gt\.\d{4}-\d\d-\d\d\)/)
    expect(asked).not.toContain('is_active')
  })

  it('"open now" leaves out a place that is closed for now', async () => {
    rows = [row(), row({ id: 5, slug: 'shut', closure: { reopens_on: null, note: null } })]
    const body = (await (await call('GET', '/v1/assistant?q=cafes%20open%20now')).json()) as {
      data: { places: { id: number }[] }
    }
    expect(body.data.places.map((place) => place.id)).toEqual([4])
  })
})
