import { afterEach, describe, expect, it, vi } from 'vitest'
import { purgeAmenities, purgeBrands, purgeCategories, purgePlace, refreshSite } from '../src/lib/purge'
import type { Env } from '../src/types'

/**
 * Cache invalidation, which nothing else here covers and which fails silently
 * when it is wrong: the write succeeds, and a stale page is served for minutes.
 *
 * A fake KV records what was deleted. The keys below are the ones the API
 * actually writes - see cacheKey in lib/cache.ts.
 */

const KEYS = [
  'v1:categories:en',
  'v1:categories:my',
  'v1:categories:all-languages', // what the assistant parses category names from
  'v1:amenities:en',
  'v1:places:en:1:20',
  'v1:category:cafes:en:1:20',
  'v1:place:cafe-central:en',
  'v1:place:12:en',
  'v1:place:12:images',
]

function fakeCache(keys = KEYS) {
  const remaining = new Set(keys)
  const deleted: string[] = []

  const CACHE = {
    list: async ({ prefix }: { prefix: string }) => ({
      keys: [...remaining].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
      cursor: undefined,
    }),
    delete: async (name: string) => {
      remaining.delete(name)
      deleted.push(name)
    },
  }

  return { env: { CACHE } as unknown as Env, deleted, remaining }
}

describe('purging after a write', () => {
  it('drops every place when a category changes, not just the lists', () => {
    // A place carries its category's name and icon, so renaming a category
    // makes every cached place wrong until this purge reaches it.
    return (async () => {
      const { env, deleted } = fakeCache()
      await purgeCategories(env)

      expect(deleted).toEqual(
        expect.arrayContaining([
          'v1:categories:en',
          'v1:categories:my',
          'v1:categories:all-languages',
          'v1:places:en:1:20',
          'v1:category:cafes:en:1:20',
          'v1:place:cafe-central:en',
          'v1:place:12:en',
        ]),
      )
    })()
  })

  it('leaves the amenity catalog alone when a category changes', async () => {
    const { env, remaining } = fakeCache()
    await purgeCategories(env)
    expect(remaining.has('v1:amenities:en')).toBe(true)
  })

  it('drops only the amenity catalog when an amenity changes', async () => {
    // Places store amenity slugs, not names, so no place payload goes stale.
    const { env, deleted, remaining } = fakeCache()
    await purgeAmenities(env)

    expect(deleted).toEqual(['v1:amenities:en'])
    expect(remaining.has('v1:place:cafe-central:en')).toBe(true)
    expect(remaining.has('v1:places:en:1:20')).toBe(true)
  })

  it('drops every place when a branch changes, since its sisters list it', async () => {
    // A branch is in its sisters' cached pages - their "other branches" list
    // and the branch count on each - so purging only its own entry would leave
    // those showing the old name, photo or hours.
    const { env, deleted, remaining } = fakeCache([...KEYS, 'v1:place:shwe-ba-sanchaung:en'])
    await purgePlace(env, 12, 'cafe-central', { branch: true })

    expect(deleted).toEqual(
      expect.arrayContaining(['v1:place:shwe-ba-sanchaung:en', 'v1:place:12:en', 'v1:places:en:1:20']),
    )
    expect(remaining.has('v1:amenities:en')).toBe(true)
    expect(remaining.has('v1:categories:en')).toBe(true)
  })

  it('drops every place and list, but not the catalogs, when a brand changes', async () => {
    // Every branch shows the brand's name, logo and shared details.
    const { env, deleted, remaining } = fakeCache()
    await purgeBrands(env)

    expect(deleted).toEqual(
      expect.arrayContaining(['v1:place:cafe-central:en', 'v1:places:en:1:20', 'v1:category:cafes:en:1:20']),
    )
    expect(remaining.has('v1:amenities:en')).toBe(true)
    expect(remaining.has('v1:categories:en')).toBe(true)
  })

  it('drops a place under both the id and the slug it is addressed by', async () => {
    const { env, deleted } = fakeCache()
    await purgePlace(env, 12, 'cafe-central')

    expect(deleted).toEqual(
      expect.arrayContaining([
        'v1:place:12:en',
        'v1:place:12:images',
        'v1:place:cafe-central:en',
        'v1:category:cafes:en:1:20',
        'v1:places:en:1:20',
      ]),
    )
  })

  it('does nothing, and does not throw, when KV is not configured', async () => {
    // The binding is optional: the API works without it, just talking to
    // Postgres more.
    await expect(purgeCategories({} as Env)).resolves.toBeUndefined()
    await expect(purgePlace({} as Env, 1, 'x')).resolves.toBeUndefined()
  })

  it('swallows a KV failure rather than failing the write', async () => {
    // The entry expires on its own within minutes; losing the edit would be
    // the worse outcome.
    const env = {
      CACHE: {
        list: async () => {
          throw new Error('KV is having a day')
        },
        delete: async () => {},
      },
    } as unknown as Env

    await expect(purgeCategories(env)).resolves.toBeUndefined()
  })
})

/**
 * The website's cache. Without this call a dashboard edit reached the site
 * only when its stale-while-revalidate cache was next refreshed - on a quiet
 * site, a deleted place stayed listed until somebody happened to visit twice.
 */
describe('refreshing the website after a write', () => {
  const site = {
    SITE_REVALIDATE_URL: 'https://site.example/api/revalidate',
    SITE_REVALIDATE_SECRET: 's3cret',
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubFetch(response: () => Promise<Response>) {
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return response()
    })
    return calls
  }

  it('posts to the site with the shared secret on every kind of write', async () => {
    const calls = stubFetch(async () => new Response('{}'))

    await purgePlace(site as Env, 12, 'cafe-central')
    await purgeCategories(site as Env)
    await purgeAmenities(site as Env)

    expect(calls).toHaveLength(3)
    for (const call of calls) {
      expect(call.url).toBe(site.SITE_REVALIDATE_URL)
      expect(call.init?.method).toBe('POST')
      expect(new Headers(call.init?.headers).get('Authorization')).toBe('Bearer s3cret')
    }
  })

  it('does nothing when the site is not configured', async () => {
    const calls = stubFetch(async () => new Response('{}'))

    await refreshSite({} as Env)
    // Half-configured is not configured: a URL without a secret would only
    // ever be refused.
    await refreshSite({ SITE_REVALIDATE_URL: site.SITE_REVALIDATE_URL } as Env)

    expect(calls).toHaveLength(0)
  })

  it('swallows a failure rather than failing the write', async () => {
    // A missed refresh means the site catches up within minutes; losing the
    // edit would be worse.
    vi.spyOn(console, 'error').mockImplementation(() => {})

    stubFetch(async () => new Response('nope', { status: 500 }))
    await expect(refreshSite(site as Env)).resolves.toBeUndefined()

    stubFetch(async () => {
      throw new Error('site is asleep')
    })
    await expect(purgePlace(site as Env, 1, 'x')).resolves.toBeUndefined()
  })
})
