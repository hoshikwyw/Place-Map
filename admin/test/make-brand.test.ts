import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * "Make a brand" from a suggested group: all or nothing. It writes to several
 * rows one at a time, so the case that matters is a failure partway - the
 * places already linked must be put back and the new brand removed, or the
 * group drops out of the suggestions half-done and a second press makes a
 * second brand.
 */

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}))

class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect to ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

const row = (id: number, en: string) => ({
  id,
  category_id: 1,
  slug: `place-${id}`,
  name: { en },
  description: null,
  address: null,
  lat: null,
  lng: null,
  phone: null,
  website: null,
  opening_hours: null,
  rating: null,
  rating_count: 0,
  is_active: true,
  sort_order: 0,
  brand_id: null,
  branch: null,
})

let places: Record<number, ReturnType<typeof row>> = {}
let failPatchOf: number | null = null
let calls: { method: string; path: string; search: string; body: unknown }[] = []

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(async () => {
  jar.clear()
  places = { 1: row(1, 'Shwe Ba'), 2: row(2, 'Shwe Ba Sanchaung') }
  failPatchOf = null
  calls = []

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path: url.pathname, search: url.search, body })

    const place = url.pathname.match(/^\/v1\/admin\/places\/(\d+)$/)
    if (place && method === 'GET') return json({ data: places[Number(place[1])] })
    if (url.pathname === '/v1/brands' && method === 'POST') return json({ data: { id: 9, slug: body.slug } }, 201)
    const patch = url.pathname.match(/^\/v1\/places\/(\d+)$/)
    if (patch && method === 'PATCH') {
      if (Number(patch[1]) === failPatchOf && body.brand_id === 9) return json({ error: { message: 'boom' } }, 400)
      return json({ data: {} })
    }
    if (url.pathname === '/v1/brands/9' && method === 'DELETE') return json({ data: {} })
    throw new Error(`unexpected ${method} ${url.pathname}`)
  })

  const { startSession } = await import('@/lib/auth')
  await startSession()
})

afterEach(() => vi.unstubAllGlobals())

async function make(ids = [1, 2]) {
  const { makeBrandFromGroup } = await import('@/actions/brands')
  return makeBrandFromGroup(ids, {}, new FormData())
}

const writes = () => calls.filter((call) => call.method !== 'GET')

describe('makeBrandFromGroup', () => {
  it('creates the brand, links every place, and splits the branch out of the name', async () => {
    await expect(make()).rejects.toMatchObject({ to: '/brands/9' })

    expect(writes()[0]).toMatchObject({ method: 'POST', path: '/v1/brands', body: { slug: 'shwe-ba', name: { en: 'Shwe Ba' } } })
    expect(calls.find((c) => c.path === '/v1/places/1')?.body).toEqual({ brand_id: 9 })
    // Nobody looked the places over: they stay on "To check".
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.search)).toEqual(['?checked=false', '?checked=false'])
    expect(calls.find((c) => c.path === '/v1/places/2')?.body).toEqual({
      brand_id: 9,
      name: { en: 'Shwe Ba' },
      branch: { en: 'Sanchaung' },
    })
  })

  it('puts everything back when a place fails partway', async () => {
    failPatchOf = 2
    const result = await make()

    expect(result.error).toMatch(/Nothing was changed/)
    // Place 1 was linked, then restored to how it was; the brand is gone.
    const toPlace1 = calls.filter((c) => c.path === '/v1/places/1' && c.method === 'PATCH').map((c) => c.body)
    expect(toPlace1).toEqual([{ brand_id: 9 }, { brand_id: null, name: { en: 'Shwe Ba' }, branch: null }])
    expect(writes().at(-1)).toMatchObject({ method: 'DELETE', path: '/v1/brands/9' })
  })

  it('writes nothing when the places no longer look like one business', async () => {
    places[2] = row(2, 'Something Else Entirely')
    const result = await make()

    expect(result.error).toMatch(/no longer look like one business/)
    expect(writes()).toEqual([])
  })
})
