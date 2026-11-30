import { describe, expect, it } from 'vitest'
import { branchTitle } from '@place-map/shared'
import { toPlace, toPlaceSummary } from '../src/lib/serialize'
import type { Env } from '../src/types'

/**
 * Branches: a place that points at a brand. What a reader sees is the brand's
 * name and logo on every branch, and the brand's shared details wherever a
 * branch has none of its own. These are the rules that decide it.
 */

const env = { IMAGEKIT_URL_ENDPOINT: 'https://img.test' } as Env

const brand = (fields: Record<string, unknown> = {}) => ({
  id: 7,
  slug: 'shwe-ba',
  name: { en: 'Shwe Ba', my: 'ရွှေဘ' },
  description: { en: 'Tea shop with branches across Yangon.' },
  logo: 'brands/shwe-ba.webp',
  website: 'https://shweba.example',
  links: [{ type: 'facebook', url: 'https://facebook.com/shweba' }],
  is_active: true,
  ...fields,
})

const row = (fields: Record<string, unknown> = {}) => ({
  id: 1,
  slug: 'shwe-ba-junction-city',
  name: { en: 'Shwe Ba', my: 'ရွှေဘ' },
  branch: { en: 'Junction City', my: 'ဂျန်ရှင်းစီးတီး' },
  brand_id: 7,
  brand: brand(),
  description: null,
  address: 'Bogyoke Aung San Rd',
  lat: 16.78,
  lng: 96.15,
  phone: null,
  website: null,
  links: [],
  opening_hours: null,
  rating: null,
  rating_count: 0,
  amenities: [],
  category: { id: 1, slug: 'cafes', name: { en: 'Cafes' }, icon: null },
  images: [],
  ...fields,
})

describe('a branch', () => {
  it('carries its brand, with the logo as a full URL and the live branch count', () => {
    const place = toPlace(env, row(), 'en', 'en', new Map([[7, 3]]))

    expect(place.brand).toEqual({
      id: 7,
      slug: 'shwe-ba',
      name: 'Shwe Ba',
      logo: 'https://img.test/brands/shwe-ba.webp',
      branch_count: 3,
    })
    expect(place.branch).toBe('Junction City')
  })

  it('names itself in the requested language', () => {
    const place = toPlace(env, row(), 'my', 'en')
    expect(place.brand?.name).toBe('ရွှေဘ')
    expect(place.branch).toBe('ဂျန်ရှင်းစီးတီး')
  })

  it('counts itself when no count was looked up', () => {
    // A brand missing from the counts map still has at least this branch.
    expect(toPlace(env, row(), 'en', 'en').brand?.branch_count).toBe(1)
  })

  it('shows the brand’s description, website and links where it has none', () => {
    const place = toPlace(env, row(), 'en', 'en')
    expect(place.description).toBe('Tea shop with branches across Yangon.')
    expect(place.website).toBe('https://shweba.example')
    expect(place.links).toEqual([{ type: 'facebook', url: 'https://facebook.com/shweba' }])
  })

  it('keeps its own description, website and links over the brand’s', () => {
    const place = toPlace(
      env,
      row({
        description: { en: 'The one with the garden.' },
        website: 'https://junction.example',
        links: [{ type: 'viber', url: 'https://viber.example/junction' }],
      }),
      'en',
      'en',
    )
    expect(place.description).toBe('The one with the garden.')
    expect(place.website).toBe('https://junction.example')
    expect(place.links).toEqual([{ type: 'viber', url: 'https://viber.example/junction' }])
  })

  it('drops a hidden brand entirely, and keeps the place', () => {
    // Hiding a brand takes its name and shared details off every branch; the
    // branches are real places and stay listed on their own.
    const place = toPlace(env, row({ brand: brand({ is_active: false }) }), 'en', 'en')
    expect(place.brand).toBeNull()
    expect(place.description).toBeNull()
    expect(place.website).toBeNull()
    expect(place.links).toEqual([])
  })

  it('lists its sister branches as list rows, with the same count', () => {
    const sister = row({ id: 2, slug: 'shwe-ba-sanchaung', branch: { en: 'Sanchaung' } })
    const place = toPlace(env, row(), 'en', 'en', new Map([[7, 2]]), [sister])

    expect(place.branches).toHaveLength(1)
    expect(place.branches[0]).toMatchObject({ slug: 'shwe-ba-sanchaung', branch: 'Sanchaung' })
    expect(place.branches[0]?.brand?.branch_count).toBe(2)
  })
})

describe('an independent place', () => {
  it('has no brand, no branch and no sister branches', () => {
    const place = toPlace(env, row({ brand: null, brand_id: null, branch: null }), 'en', 'en')
    expect(place.brand).toBeNull()
    expect(place.branch).toBeNull()
    expect(place.branches).toEqual([])
  })

  it('reads the same from a row written before brands existed', () => {
    // A cached row, or one read by an API that predates the migration, has no
    // brand columns at all.
    const old: Record<string, unknown> = row()
    delete old.brand
    delete old.brand_id
    delete old.branch
    const summary = toPlaceSummary(env, old, 'en', 'en')
    expect(summary.brand).toBeNull()
    expect(summary.branch).toBeNull()
  })
})

describe('branchTitle', () => {
  it('joins the name and the branch, or gives the name alone', () => {
    expect(branchTitle({ name: 'Shwe Ba', branch: 'Junction City' })).toBe('Shwe Ba · Junction City')
    expect(branchTitle({ name: 'Cafe Central', branch: null })).toBe('Cafe Central')
  })
})
