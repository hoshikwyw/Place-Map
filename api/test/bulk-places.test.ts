import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BULK_PLACES_MAX, BulkUpdatePlacesSchema } from '@place-map/shared'
import worker from '../src/index'
import type { Env } from '../src/types'

/**
 * PATCH /v1/places - one change to many places, the dashboard's bulk bar.
 * Against a fake PostgREST: what matters is that it is one UPDATE over the
 * ids, that leaving a brand clears the branch name, and that it purges.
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

let updates: { query: string; body: Record<string, unknown> }[] = []
/** The ids the fake database says it changed. */
let changed: number[] = []
let revalidated = 0

beforeEach(() => {
  updates = []
  changed = [4, 7]
  revalidated = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname === '/rest/v1/places' && init?.method === 'PATCH') {
      updates.push({ query: decodeURIComponent(url.search), body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify(changed.map((id) => ({ id }))), { headers: { 'Content-Type': 'application/json' } })
    }
    if (url.href === 'https://site.test/api/revalidate') {
      revalidated += 1
      return new Response(null, { status: 200 })
    }
    throw new Error(`unexpected request to ${url.href}`)
  })
})

afterEach(() => vi.unstubAllGlobals())

const patch = (body: unknown, key = 'key', extra: Partial<Env> = {}) =>
  worker.fetch(
    new Request('https://api.test/v1/places', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
      body: JSON.stringify(body),
    }),
    { ...env, ...extra } as Env,
    ctx,
  )

describe('PATCH /v1/places', () => {
  it('needs the key', async () => {
    expect((await patch({ ids: [1], changes: { is_active: false } }, 'wrong')).status).toBe(401)
    expect(updates).toHaveLength(0)
  })

  it('is one update over every id, and says which were changed and which were not found', async () => {
    const response = await patch({ ids: [4, 7, 99], changes: { is_active: false } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { updated: [4, 7], missing: [99] } })

    expect(updates).toHaveLength(1)
    expect(updates[0]!.query).toContain('id=in.(4,7,99)')
    expect(updates[0]!.body).toEqual({ is_active: false })
  })

  it('clears the branch name when the brand is cleared', async () => {
    await patch({ ids: [4], changes: { brand_id: null } })
    expect(updates[0]!.body).toEqual({ brand_id: null, branch: null })
  })

  it('keeps the branch names when a brand is set', async () => {
    await patch({ ids: [4], changes: { brand_id: 3 } })
    expect(updates[0]!.body).toEqual({ brand_id: 3 })
  })

  it('refreshes the site once for the whole batch', async () => {
    await patch(
      { ids: [4, 7], changes: { category_id: 2 } },
      'key',
      { SITE_REVALIDATE_URL: 'https://site.test/api/revalidate', SITE_REVALIDATE_SECRET: 's' } as Partial<Env>,
    )
    expect(revalidated).toBe(1)
  })

  it('refuses what it cannot apply to every place alike', async () => {
    for (const body of [
      { ids: [], changes: { is_active: true } },
      { ids: [1, 1], changes: { is_active: true } },
      { ids: [1], changes: {} },
      { ids: [1], changes: { name: { en: 'Same name for all' } } },
      { ids: Array.from({ length: BULK_PLACES_MAX + 1 }, (_, index) => index + 1), changes: { is_active: true } },
    ]) {
      expect((await patch(body)).status).toBe(400)
    }
    expect(updates).toHaveLength(0)
  })
})

describe('BulkUpdatePlacesSchema', () => {
  it('takes a brand of null as "no brand", not as missing', () => {
    expect(BulkUpdatePlacesSchema.parse({ ids: [1], changes: { brand_id: null } }).changes).toEqual({ brand_id: null })
  })
})
