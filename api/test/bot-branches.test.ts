import { describe, expect, it } from 'vitest'
import type { Place, PlaceSummary } from '@place-map/shared'
import { formatPlace } from '../src/bot/format'
import { decode, placeKeyboard, placesKeyboard, type Action } from '../src/bot/keyboards'

/**
 * Branches in the Telegram bot: the full name on the card and in every list,
 * and the sister branches as buttons on the card itself, so getting to the
 * other location is one tap and "Back" still goes where it went before.
 */

const brand = { id: 7, slug: 'shwe-ba', name: 'Shwe Ba', logo: null, branch_count: 3 }

const summary = (over: Partial<PlaceSummary> = {}): PlaceSummary =>
  ({
    id: 2,
    slug: 'shwe-ba-sanchaung',
    category: { id: 1, slug: 'cafes', name: 'Cafes', icon: '☕', icon_image: null },
    name: 'Shwe Ba',
    brand,
    branch: 'Sanchaung',
    description: null,
    address: null,
    location: null,
    phone: null,
    website: null,
    links: [],
    opening_hours: null,
    price: null,
    amenities: [],
    rating: null,
    rating_count: 0,
    image: null,
    ...over,
  }) as PlaceSummary

const place = (over: Partial<Place> = {}): Place =>
  ({
    ...summary({ id: 1, slug: 'shwe-ba-junction', branch: 'Junction City' }),
    images: [],
    branches: [summary(), summary({ id: 3, slug: 'shwe-ba-ahlone', branch: 'Ahlone' })],
    ...over,
  }) as Place

/** The callback buttons of a keyboard, decoded, keyed by their label. */
function callbacks(rows: { text: string; callback_data?: string }[][]): Map<string, Action | null> {
  return new Map(rows.flat().filter((b) => b.callback_data).map((b) => [b.text, decode(b.callback_data)]))
}

describe('a branch on the bot', () => {
  it('is titled with its branch, and says the others are below', () => {
    const text = formatPlace(place(), 'en')
    expect(text).toContain('<b>Shwe Ba · Junction City</b>')
    expect(text).toContain('2 other branches - below')
  })

  it('gives the true count, and how many have a button, when there are more than six', () => {
    // A brand of 10: nine others, but `branches` and the keyboard both stop short.
    const many = Array.from({ length: 9 }, (_, i) => summary({ id: 100 + i, branch: `B${i}` }))
    const text = formatPlace(place({ brand: { ...brand, branch_count: 10 }, branches: many }), 'en')
    expect(text).toContain('9 other branches - 6 below')
  })

  it('says nothing about branches for an independent place', () => {
    const text = formatPlace(place({ brand: null, branch: null, branches: [] }), 'en')
    expect(text).toContain('<b>Shwe Ba</b>')
    expect(text).not.toContain('other branch')
  })

  it('reads a cached place from before brands existed', () => {
    const old = place() as Partial<Place>
    delete old.branches
    expect(() => formatPlace(old as Place, 'en')).not.toThrow()
  })

  it('offers each sister as a button that returns to the same list', () => {
    // Opened from page 4 of category 1: the sister must go back there too,
    // not to the branch it was opened from.
    const back: Action = { type: 'category', id: 1, page: 4 }
    const buttons = callbacks(placeKeyboard(place(), back, 'en').inline_keyboard)

    expect(buttons.get('🏪 Sanchaung')).toEqual({ type: 'place', id: 2, categoryId: 1, page: 4 })
    expect(buttons.get('🏪 Ahlone')).toEqual({ type: 'place', id: 3, categoryId: 1, page: 4 })
  })

  it('keeps a shared location through to the sister, from a nearby list', () => {
    const back: Action = { type: 'nearby', categoryId: 0, at: { lat: 16.78, lng: 96.15 }, page: 2 }
    const buttons = callbacks(placeKeyboard(place(), back, 'en').inline_keyboard)

    expect(buttons.get('🏪 Sanchaung')).toEqual({
      type: 'nearPlace',
      id: 2,
      categoryId: 0,
      at: { lat: 16.78, lng: 96.15 },
      page: 2,
    })
  })

  it('shows at most six sisters, two to a row, every callback within 64 bytes', () => {
    const many = Array.from({ length: 9 }, (_, i) => summary({ id: 100 + i, branch: `Branch ${i}` }))
    const back: Action = { type: 'category', id: 999999, page: 99999 }
    const rows = placeKeyboard(place({ branches: many }), back, 'en').inline_keyboard
    const sisters = rows.flat().filter((b) => b.text.startsWith('🏪'))

    expect(sisters).toHaveLength(6)
    expect(rows.filter((row) => row.some((b) => b.text.startsWith('🏪'))).every((row) => row.length <= 2)).toBe(true)
    for (const b of rows.flat()) {
      if (b.callback_data) expect(new TextEncoder().encode(b.callback_data).length).toBeLessThanOrEqual(64)
    }
  })

  it('lists branches by their full name in a category list', () => {
    const rows = placesKeyboard([summary()], 1, 1, 1, 'en').inline_keyboard
    expect(rows[0]?.[0]?.text).toBe('Shwe Ba · Sanchaung')
  })
})
