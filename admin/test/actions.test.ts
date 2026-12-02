import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Every server action re-checks the session.
 *
 * This is the test the dashboard most needed. A server action is a POST
 * endpoint with a generated URL - a signed-out stranger can call one directly,
 * and the `requireSession()` on the page that rendered the form guards
 * rendering, not the POST. Each action file says so in a comment; nothing
 * checked it.
 *
 * The list is built by *reading the modules*, not by naming the actions, so an
 * action added later is covered the day it is written. Forgetting the guard
 * fails this test; the only way to pass without one is to add the export to
 * PUBLIC below and say why.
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

/**
 * Actions anybody may call, named one by one with the reason.
 *
 * `signIn` is how a session begins, so requiring one would lock the dashboard
 * for good. It has its own protection - the password - and its own tests.
 * `signOut` only ends a session; demanding a valid one to throw it away would
 * mean an expired cookie could not be cleared.
 */
const PUBLIC = new Set(['signIn', 'signOut'])

const MODULES = {
  activity: () => import('@/actions/activity'),
  amenities: () => import('@/actions/amenities'),
  brands: () => import('@/actions/brands'),
  'map-link': () => import('@/actions/map-link'),
  categories: () => import('@/actions/categories'),
  images: () => import('@/actions/images'),
  places: () => import('@/actions/places'),
  reviews: () => import('@/actions/reviews'),
  'search-misses': () => import('@/actions/search-misses'),
  suggestions: () => import('@/actions/suggestions'),
  auth: () => import('@/actions/auth'),
}

/** Plausible arguments. The guard runs first, so none of these is reached. */
const ARGS: unknown[] = [1, 'a-slug', {}, new FormData()]

/** Every action is async, but their return types differ; this says so once. */
type Action = (...args: never[]) => Promise<unknown>

let fetched = 0

beforeEach(() => {
  jar.clear()
  fetched = 0
  vi.stubGlobal('fetch', async () => {
    fetched += 1
    return new Response(JSON.stringify({ data: {} }), {
      headers: { 'Content-Type': 'application/json' },
    })
  })
})

afterEach(() => vi.unstubAllGlobals())

async function everyAction() {
  const found: { file: string; name: string; fn: Action }[] = []

  for (const [file, load] of Object.entries(MODULES)) {
    const module = (await load()) as Record<string, unknown>
    for (const [name, value] of Object.entries(module)) {
      if (typeof value === 'function') {
        found.push({ file, name, fn: value as Action })
      }
    }
  }

  return found
}

describe('the guard on every action', () => {
  it('loads every file in src/actions, not just the ones named above', async () => {
    // MODULES is a hand-written list, so a new action file is unguarded by this
    // test until someone remembers to add it. reviews.ts was missed exactly so.
    const { readdirSync } = await import('node:fs')
    const { fileURLToPath } = await import('node:url')
    const dir = fileURLToPath(new URL('../src/actions', import.meta.url))
    const files = readdirSync(dir)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => file.replace(/\.ts$/, ''))
    expect(Object.keys(MODULES).sort()).toEqual(files.sort())
  })

  it('finds the actions to check in the first place', async () => {
    // Without this, a broken import would quietly make every test below pass
    // by having nothing to run against.
    const actions = await everyAction()
    expect(actions.length).toBeGreaterThanOrEqual(19)
  }, 30_000)

  it('sends a signed-out caller to the login page', async () => {
    const actions = await everyAction()
    const guarded = actions.filter((action) => !PUBLIC.has(action.name))

    for (const { file, name, fn } of guarded) {
      let error: unknown
      try {
        await fn(...(ARGS as never[]))
      } catch (caught) {
        error = caught
      }

      expect(error, `${file}.${name} did not redirect`).toBeInstanceOf(Redirected)
      expect((error as Redirected).to, `${file}.${name}`).toBe('/login')
    }
  }, 30_000)

  it('reaches neither the API nor ImageKit on the way out', async () => {
    // A guard that runs after the write would still redirect, and still have
    // done the thing.
    const actions = await everyAction()

    for (const { file, name, fn } of actions.filter((action) => !PUBLIC.has(action.name))) {
      fetched = 0
      await fn(...(ARGS as never[])).catch(() => {})
      expect(fetched, `${file}.${name} called out before checking the session`).toBe(0)
    }
  }, 30_000)

  it('leaves exactly two actions open, and they are the two expected', async () => {
    // Pins the allowlist itself: adding to it has to be a deliberate edit here.
    const actions = await everyAction()
    const open = actions.filter((action) => PUBLIC.has(action.name)).map((action) => action.name)
    expect(open.sort()).toEqual(['signIn', 'signOut'])
  }, 30_000)
})

describe('signing in', () => {
  it('refuses a wrong password without saying what was wrong', async () => {
    const { signIn } = await import('@/actions/auth')
    const form = new FormData()
    form.set('password', 'hunter2')

    const result = await signIn({}, form)
    expect(result.error).toBe('Wrong password')
    expect(jar.has('place_map_session')).toBe(false)
    // The only cookie is the toast that says so.
    expect(JSON.parse(jar.get('place-map-flash') ?? '{}')).toMatchObject({ type: 'error', title: 'Wrong password' })
  })

  it('refuses a missing password field', async () => {
    const { signIn } = await import('@/actions/auth')
    expect((await signIn({}, new FormData())).error).toBe('Wrong password')
  })

  it('starts a session and lands on the overview', async () => {
    const { signIn } = await import('@/actions/auth')
    const form = new FormData()
    form.set('password', 'correct-horse-battery-staple')

    await expect(signIn({}, form)).rejects.toMatchObject({ to: '/' })
    expect(jar.has('place_map_session')).toBe(true)
  })
})

describe('signing out', () => {
  it('clears the session and lands on the login page', async () => {
    const { signOut } = await import('@/actions/auth')
    jar.set('place_map_session', 'whatever')

    await expect(signOut()).rejects.toMatchObject({ to: '/login' })
    expect(jar.has('place_map_session')).toBe(false)
  })

  it('works when there was no session to begin with', async () => {
    // An expired cookie still has to be clearable.
    const { signOut } = await import('@/actions/auth')
    await expect(signOut()).rejects.toMatchObject({ to: '/login' })
  })
})

describe('the toast each action leaves (lib/flash.ts)', () => {
  const toast = () => JSON.parse(jar.get('place-map-flash') ?? 'null')

  async function signedIn() {
    const { signIn } = await import('@/actions/auth')
    const form = new FormData()
    form.set('password', 'correct-horse-battery-staple')
    await signIn({}, form).catch(() => {})
    jar.delete('place-map-flash')
  }

  it('says "Signed in" and "Signed out"', async () => {
    const { signIn, signOut } = await import('@/actions/auth')
    const form = new FormData()
    form.set('password', 'correct-horse-battery-staple')
    await signIn({}, form).catch(() => {})
    expect(toast()).toMatchObject({ type: 'success', title: 'Signed in' })
    await signOut().catch(() => {})
    expect(toast()).toMatchObject({ type: 'info', title: 'Signed out' })
  })

  it('survives a redirect: set before it, for the page it lands on', async () => {
    await signedIn()
    const { deletePlace } = await import('@/actions/places')
    await expect(deletePlace(1)).rejects.toMatchObject({ to: '/places' })
    expect(toast()).toMatchObject({ type: 'success', title: 'Place deleted' })
  })

  it('turns a refused delete into an error toast instead of a crashed page', async () => {
    await signedIn()
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ error: { message: 'Place is in use' } }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const { deletePlace } = await import('@/actions/places')
    await expect(deletePlace(1)).resolves.toBeUndefined()
    expect(toast()).toMatchObject({ type: 'error', title: 'Place is in use' })
  })

  it('toasts a form error as well as returning it to the form', async () => {
    await signedIn()
    const { createBrand } = await import('@/actions/brands')
    const result = await createBrand({}, new FormData())
    expect(result.error).toBeTruthy()
    expect(toast()).toMatchObject({ type: 'error', title: result.error })
  })

  it('says which way a review went', async () => {
    await signedIn()
    const { publish } = await import('@/actions/reviews')
    await publish(1, false)
    expect(toast()).toMatchObject({ type: 'success', title: 'Review hidden' })
    await publish(1, true)
    expect(toast()).toMatchObject({ type: 'success', title: 'Review published' })
  })
})

describe('saving an existing record', () => {
  it('goes back to the list with a toast, as categories and amenities do', async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})

    const place = new FormData()
    place.set('category_id', '1')
    place.set('slug', 'a-place')
    place.set('name.en', 'A place')
    const { updatePlace } = await import('@/actions/places')
    await expect(updatePlace(1, {}, place)).rejects.toMatchObject({ to: '/places' })
    expect(JSON.parse(jar.get('place-map-flash')!)).toMatchObject({ title: 'Place saved' })

    const brand = new FormData()
    brand.set('slug', 'a-brand')
    brand.set('name.en', 'A brand')
    const { updateBrand } = await import('@/actions/brands')
    await expect(updateBrand(1, {}, brand)).rejects.toMatchObject({ to: '/brands' })
    expect(JSON.parse(jar.get('place-map-flash')!)).toMatchObject({ title: 'Brand saved' })
  })
})

describe('the bulk bar on the places list', () => {
  let sent: { url: string; body: unknown }[] = []

  beforeEach(async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})
    jar.delete('place-map-flash')

    sent = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { ids: number[] }
        sent.push({ url, body })
        return Response.json({ data: { updated: body.ids.filter((id) => id !== 99), missing: body.ids.filter((id) => id === 99) } })
      }
      if (url.includes('/v1/admin/categories')) return Response.json({ data: [{ id: 3, slug: 'cafes', name: { en: 'Cafes' } }] })
      if (url.includes('/v1/admin/brands')) return Response.json({ data: [{ id: 5, slug: 'shwe-ba', name: { en: 'Shwe Ba' } }] })
      return Response.json({ data: {} })
    })
  })

  const bulk = async (fields: Record<string, string>, ids = ['4', '7']) => {
    const form = new FormData()
    for (const id of ids) form.append('ids', id)
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    const { bulkUpdatePlaces } = await import('@/actions/places')
    return bulkUpdatePlaces({}, form)
  }
  const toast = () => JSON.parse(jar.get('place-map-flash') ?? 'null')

  it('hides every ticked place in one request, and says how many', async () => {
    const result = await bulk({ op: 'hide' })
    expect(result.done).toBeTypeOf('number')
    expect(sent).toEqual([{ url: 'https://api.test/v1/places', body: { ids: [4, 7], changes: { is_active: false } } }])
    expect(toast()).toMatchObject({ type: 'success', title: 'Hid 2 places' })
  })

  it('names the category they moved to', async () => {
    await bulk({ op: 'category', category_id: '3' })
    expect(sent[0]!.body).toEqual({ ids: [4, 7], changes: { category_id: 3 } })
    expect(toast()).toMatchObject({ title: 'Moved 2 places to Cafes' })
  })

  it('links them to a brand, and says the branch names are still to do', async () => {
    await bulk({ op: 'brand', brand_id: '5' })
    expect(sent[0]!.body).toEqual({ ids: [4, 7], changes: { brand_id: 5 } })
    expect(toast()).toMatchObject({ title: 'Linked 2 places to Shwe Ba', description: 'Give each its branch name on its own page.' })
  })

  it('marks every ticked place checked', async () => {
    await bulk({ op: 'checked' })
    expect(sent[0]!.body).toEqual({ ids: [4, 7], changes: { checked: true } })
    expect(toast()).toMatchObject({ type: 'success', title: 'Marked 2 places checked' })
  })

  it('closes every ticked place until one day with one note, and reopens them', async () => {
    await bulk({ op: 'close', closure_reopens: '2999-04-18', 'closure_note.en': 'Thingyan' })
    expect(sent[0]!.body).toEqual({ ids: [4, 7], changes: { closure: { reopens_on: '2999-04-18', note: { en: 'Thingyan' } } } })
    expect(toast()).toMatchObject({ title: 'Closed 2 places until 18 Apr 2999' })

    await bulk({ op: 'close', closure_reopens: '' })
    expect(toast()).toMatchObject({ title: 'Closed 2 places for now' })

    // Whatever was typed beside it, Reopen only reopens.
    await bulk({ op: 'reopen', closure_reopens: '2999-04-18' })
    expect(sent[2]!.body).toEqual({ ids: [4, 7], changes: { closure: null } })
    expect(toast()).toMatchObject({ title: 'Reopened 2 places' })
  })

  it('closes nothing for a day that has come, or a note too long', async () => {
    expect((await bulk({ op: 'close', closure_reopens: '2020-04-18' })).error).toContain('must be after today')
    expect((await bulk({ op: 'close', 'closure_note.en': 'x'.repeat(201) })).error).toContain('200')
    expect(sent).toHaveLength(0)
  })

  it('finds the ids behind the list’s filters, or says why not', async () => {
    const { matchingPlaceIds } = await import('@/actions/places')
    let url = ''
    vi.stubGlobal('fetch', async (input: string) => {
      url = String(input)
      return Response.json({ data: [4, 7, 12] })
    })
    expect(await matchingPlaceIds({ categoryId: 3, query: 'tea', status: 'live', missing: undefined })).toEqual({ ids: [4, 7, 12] })
    expect(url).toBe('https://api.test/v1/admin/places/ids?category_id=3&status=live&q=tea')

    vi.stubGlobal('fetch', async () => Response.json({ error: { message: 'No such filter' } }, { status: 400 }))
    expect(await matchingPlaceIds({})).toEqual({ error: 'No such filter' })
  })

  it('takes "No brand" as clearing the brand', async () => {
    await bulk({ op: 'brand', brand_id: 'none' })
    expect(sent[0]!.body).toEqual({ ids: [4, 7], changes: { brand_id: null } })
  })

  it('mentions places that were deleted meanwhile', async () => {
    await bulk({ op: 'show' }, ['4', '99'])
    expect(toast()).toMatchObject({ title: 'Showed 1 place', description: '1 place had already been deleted.' })
  })

  it('refuses without a tick, a picked category or a picked brand - before calling the API', async () => {
    expect((await bulk({ op: 'hide' }, [])).error).toBeTruthy()
    expect((await bulk({ op: 'category' })).error).toBeTruthy()
    expect((await bulk({ op: 'brand' })).error).toBeTruthy()
    expect((await bulk({ op: 'delete' })).error).toBeTruthy()
    expect(sent).toHaveLength(0)
  })
})

describe('the bulk bars on the inboxes', () => {
  let sent: { method: string; url: string; body?: unknown }[] = []

  beforeEach(async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})
    jar.delete('place-map-flash')

    sent = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (method === 'PATCH') return Response.json({ data: { updated: [4, 7] } })
      if (method === 'DELETE') return Response.json({ data: { deleted: [4, 7] } })
      return Response.json({ data: {} })
    })
  })

  const formWith = (op: string, ids = ['4', '7']) => {
    const form = new FormData()
    for (const id of ids) form.append('ids', id)
    form.set('op', op)
    return form
  }
  const toast = () => JSON.parse(jar.get('place-map-flash') ?? 'null')

  it('publishes every ticked review in one request', async () => {
    const { bulkReviews } = await import('@/actions/reviews')
    expect((await bulkReviews({}, formWith('publish'))).done).toBeTypeOf('number')
    expect(sent).toEqual([{ method: 'PATCH', url: 'https://api.test/v1/reviews', body: { ids: [4, 7], is_published: true } }])
    expect(toast()).toMatchObject({ type: 'success', title: 'Published 2 reviews' })
  })

  it('deletes ticked reviews by id in the query', async () => {
    const { bulkReviews } = await import('@/actions/reviews')
    await bulkReviews({}, formWith('delete'))
    expect(sent[0]).toMatchObject({ method: 'DELETE', url: 'https://api.test/v1/reviews?ids=4,7' })
    expect(toast()).toMatchObject({ title: 'Deleted 2 reviews' })
  })

  it('marks suggestions in the inbox own words', async () => {
    const { bulkSuggestions } = await import('@/actions/suggestions')
    await bulkSuggestions({}, formWith('done'))
    expect(sent[0]).toMatchObject({ method: 'PATCH', url: 'https://api.test/v1/suggestions', body: { ids: [4, 7], status: 'done' } })
    expect(toast()).toMatchObject({ title: 'Marked 2 suggestions as acted on' })

    await bulkSuggestions({}, formWith('ignored'))
    expect(toast()).toMatchObject({ title: 'Ignored 2 suggestions' })
  })

  it('refuses nothing ticked, or a change it does not know, before calling the API', async () => {
    const { bulkReviews } = await import('@/actions/reviews')
    const { bulkSuggestions } = await import('@/actions/suggestions')
    expect((await bulkReviews({}, formWith('publish', []))).error).toBeTruthy()
    expect((await bulkReviews({}, formWith('approve'))).error).toBeTruthy()
    expect((await bulkSuggestions({}, formWith('archived'))).error).toBeTruthy()
    expect(sent).toHaveLength(0)
  })
})

describe('undo on the activity log', () => {
  let sent: { method: string; url: string; body?: unknown }[] = []
  let answer: Response

  beforeEach(async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})
    jar.delete('place-map-flash')

    sent = []
    answer = Response.json({ data: { undone: 3 } })
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      sent.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return answer
    })
  })

  const toast = () => JSON.parse(jar.get('place-map-flash') ?? 'null')

  it('sends every row of the entry in one request, and says what was undone', async () => {
    const { undoEntry } = await import('@/actions/activity')
    await undoEntry([9, 8, 7], 'Hid 3 places')
    expect(sent).toEqual([{ method: 'POST', url: 'https://api.test/v1/activity/undo', body: { ids: [9, 8, 7] } }])
    expect(toast()).toMatchObject({ type: 'success', title: 'Undone', description: 'Hid 3 places' })
  })

  it('shows the database’s refusal as it was written', async () => {
    answer = Response.json(
      { error: { code: 'bad_request', message: 'It was changed again afterwards - undo the newer change first' } },
      { status: 400 },
    )
    const { undoEntry } = await import('@/actions/activity')
    await undoEntry([5], 'Edited Tea House')
    expect(toast()).toMatchObject({ type: 'error', title: 'It was changed again afterwards - undo the newer change first' })
  })
})

describe('searches that found nothing', () => {
  let sent: { method: string; url: string; body?: unknown }[] = []
  let answer: Response

  beforeEach(async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})
    jar.delete('place-map-flash')

    sent = []
    answer = Response.json({ data: { dismissed: 1 } })
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      sent.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return answer
    })
  })

  const toast = () => JSON.parse(jar.get('place-map-flash') ?? 'null')

  it('marks one done, so it can come back if missed again', async () => {
    const { dismissMiss } = await import('@/actions/search-misses')
    await dismissMiss('mohinga stall', false)
    expect(sent).toEqual([
      { method: 'POST', url: 'https://api.test/v1/search-misses/dismiss', body: { terms: ['mohinga stall'], ignore: false } },
    ])
    expect(toast()).toMatchObject({ type: 'success', title: 'Marked done', description: '“mohinga stall”' })
  })

  it('ignores one for good', async () => {
    const { dismissMiss } = await import('@/actions/search-misses')
    await dismissMiss('asdf', true)
    expect(sent[0]?.body).toEqual({ terms: ['asdf'], ignore: true })
    expect(toast()).toMatchObject({ type: 'success', title: 'Ignored' })
  })

  it('says so when the API refuses', async () => {
    answer = Response.json({ error: { code: 'internal', message: 'Database unavailable' } }, { status: 500 })
    const { dismissMiss } = await import('@/actions/search-misses')
    await dismissMiss('mohinga', false)
    expect(toast()).toMatchObject({ type: 'error' })
  })
})

describe('the place form’s duplicate check', () => {
  let sent: string[] = []
  let answer: Response

  beforeEach(async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})

    sent = []
    answer = Response.json({ data: [{ id: 4, slug: 'tea-house', reasons: ['same_name'] }] })
    vi.stubGlobal('fetch', async (input: string) => {
      sent.push(decodeURIComponent(String(input)))
      return answer
    })
  })

  it('asks with every name, the branch, brand and pin, and leaves out the place itself', async () => {
    const { checkDuplicates } = await import('@/actions/places')
    const found = await checkDuplicates({
      names: ['Tea House', 'လက်ဖက်ရည်'],
      branches: ['Junction'],
      brandId: 7,
      lat: 16.8,
      lng: 96.15,
      exclude: 4,
    })
    expect(found).toEqual([{ id: 4, slug: 'tea-house', reasons: ['same_name'] }])
    expect(sent).toEqual([
      'https://api.test/v1/admin/places/similar?name=Tea+House&name=လက်ဖက်ရည်&branch=Junction&brand_id=7&lat=16.8&lng=96.15&exclude=4',
    ])
  })

  it('drops what a browser should not have sent', async () => {
    const { checkDuplicates } = await import('@/actions/places')
    await checkDuplicates({ names: ['x', 3, 'y'.repeat(500)], branches: 'no', brandId: 'NaN', lat: Infinity, lng: 1, exclude: null } as never)
    expect(sent[0]).toBe(`https://api.test/v1/admin/places/similar?name=x&name=${'y'.repeat(200)}`)
  })

  it('says nothing when the check cannot be made', async () => {
    answer = Response.json({ error: { message: 'Not found' } }, { status: 404 })
    const { checkDuplicates } = await import('@/actions/places')
    expect(await checkDuplicates({ names: ['x'], branches: [], brandId: null, lat: null, lng: null, exclude: null })).toEqual([])
  })
})

describe('"Still correct" on a place', () => {
  let sent: { method: string; url: string }[] = []
  let answer: Response

  beforeEach(async () => {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})
    jar.delete('place-map-flash')

    sent = []
    answer = Response.json({ data: { id: 4, checked_at: '2026-12-02T10:00:00Z' } })
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      sent.push({ method: init?.method ?? 'GET', url: String(input) })
      return answer
    })
  })

  const toast = () => JSON.parse(jar.get('place-map-flash') ?? 'null')

  it('marks it checked, and nothing else', async () => {
    const { markChecked } = await import('@/actions/places')
    await markChecked(4)
    expect(sent).toEqual([{ method: 'POST', url: 'https://api.test/v1/places/4/checked' }])
    expect(toast()).toMatchObject({ type: 'success', title: 'Marked checked' })
  })

  it('says so when it could not', async () => {
    answer = Response.json({ error: { message: 'Place 4 not found' } }, { status: 404 })
    const { markChecked } = await import('@/actions/places')
    await markChecked(4)
    expect(toast()).toMatchObject({ type: 'error', title: 'Place 4 not found' })
  })
})

describe('"Closed for now" on the place form', () => {
  let sent: Record<string, unknown>[] = []

  /** Saves the form with these fields on top of the required ones; resolves to its error, if any. */
  async function save(fields: Record<string, string>) {
    const { signIn } = await import('@/actions/auth')
    const login = new FormData()
    login.set('password', 'correct-horse-battery-staple')
    await signIn({}, login).catch(() => {})

    sent = []
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') sent.push(JSON.parse(String(init.body)))
      return Response.json({ data: { id: 1 } })
    })
    const form = new FormData()
    for (const [key, value] of Object.entries({ category_id: '1', slug: 'a-place', 'name.en': 'A place', ...fields })) {
      form.set(key, value)
    }
    const { updatePlace } = await import('@/actions/places')
    return updatePlace(1, {}, form).then((state) => state.error, () => undefined)
  }

  it('sends the date and the note in the languages filled in', async () => {
    expect(await save({ closed: 'on', closure_reopens: '2999-04-18', 'closure_note.en': ' Thingyan ', 'closure_note.my': '' })).toBeUndefined()
    expect(sent[0]!.closure).toEqual({ reopens_on: '2999-04-18', note: { en: 'Thingyan' } })
  })

  it('needs neither', async () => {
    await save({ closed: 'on', closure_reopens: '' })
    expect(sent[0]!.closure).toEqual({ reopens_on: null, note: null })
  })

  it('reopens when unticked, whatever is left in the hidden boxes', async () => {
    await save({ closure_reopens: '2999-04-18', 'closure_note.en': 'Thingyan' })
    expect(sent[0]!.closure).toBeNull()
  })

  it('refuses a reopening day that has already come, rather than closing nothing', async () => {
    expect(await save({ closed: 'on', closure_reopens: '2020-04-18' })).toContain('must be after today')
    expect(sent).toEqual([])
  })
})
