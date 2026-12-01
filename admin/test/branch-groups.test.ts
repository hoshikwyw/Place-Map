import { describe, expect, it } from 'vitest'
import type { PlaceRow } from '@/lib/api'
import { findBranchGroups, normalize, remainder } from '@/lib/branch-groups'

/**
 * Which places the Brands screen suggests grouping. Nothing here writes, but a
 * bad suggestion is one click from a wrong brand, so the edges matter: a
 * shared word is not a shared business, and a decided place stays decided.
 */

let nextId = 1
const place = (name: Record<string, string>, over: Partial<PlaceRow> = {}): PlaceRow => ({
  id: nextId++,
  category_id: 1,
  slug: `p-${nextId}`,
  name,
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
  ...over,
})

const names = (groups: ReturnType<typeof findBranchGroups>) =>
  groups.map((group) => group.places.map((p) => p.name.en).sort())

describe('findBranchGroups', () => {
  it('groups the same name, and a name followed by more words', () => {
    const groups = findBranchGroups([
      place({ en: 'Shwe Ba' }),
      place({ en: 'Shwe Ba Sanchaung' }),
      place({ en: 'shwe ba' }),
      place({ en: 'Rangoon Tea House' }),
    ])
    expect(names(groups)).toEqual([['Shwe Ba', 'Shwe Ba Sanchaung', 'shwe ba']])
    expect(groups[0]?.name.en).toBe('Shwe Ba')
  })

  it('needs a word boundary - a longer word is a different name', () => {
    expect(findBranchGroups([place({ en: 'Shwe Ba' }), place({ en: 'Shwe Bakery' })])).toEqual([])
  })

  it('does not treat a one-word name as the start of others - "Cafe" is a kind of place', () => {
    expect(findBranchGroups([place({ en: 'Cafe' }), place({ en: 'Cafe Amazon' }), place({ en: 'Cafe Sanchaung' })])).toEqual([])
    // ...which also leaves a real pair among them free to be found.
    const groups = findBranchGroups([place({ en: 'Cafe' }), place({ en: 'Cafe Amazon' }), place({ en: 'Cafe Amazon Junction' })])
    expect(names(groups)).toEqual([['Cafe Amazon', 'Cafe Amazon Junction']])
  })

  it('needs a long one-word name before two identical ones count as one business', () => {
    expect(findBranchGroups([place({ en: 'Cafe' }), place({ en: 'Cafe' })])).toEqual([])
    expect(findBranchGroups([place({ en: 'Starbucks' }), place({ en: 'Starbucks' })])).toHaveLength(1)
  })

  it('ignores names too short to mean one business', () => {
    expect(findBranchGroups([place({ en: 'Bar' }), place({ en: 'Bar Sanchaung' })])).toEqual([])
  })

  it('leaves out places that already have a brand', () => {
    expect(findBranchGroups([place({ en: 'Shwe Ba' }), place({ en: 'Shwe Ba' }, { brand_id: 3 })])).toEqual([])
  })

  it('matches on any language, and names the brand in each', () => {
    const groups = findBranchGroups([
      place({ en: 'Golden Cup', my: 'ရွှေခွက်' }),
      place({ en: 'Golden Cup Coffee', my: 'ရွှေခွက်' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.name).toEqual({ en: 'Golden Cup', my: 'ရွှေခွက်' })
  })

  it('ignores punctuation and case', () => {
    expect(normalize('  Shwe-Ba,  CAFÉ ')).toBe('shwe ba café')
    expect(findBranchGroups([place({ en: 'Shwe-Ba' }), place({ en: 'shwe ba (Ahlone)' })])).toHaveLength(1)
  })

  it('chains: a with b and b with c is one group', () => {
    const groups = findBranchGroups([
      place({ en: 'Lucky Seven' }),
      place({ en: 'Lucky Seven Downtown' }),
      place({ en: 'Lucky Seven', my: 'လပ်ကီး ၇' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.places).toHaveLength(3)
  })
})

describe('remainder', () => {
  it('is the branch part of a name, or null', () => {
    expect(remainder('Shwe Ba Sanchaung', 'Shwe Ba')).toBe('Sanchaung')
    expect(remainder('Shwe Ba', 'Shwe Ba')).toBeNull()
    expect(remainder('Other Place', 'Shwe Ba')).toBeNull()
  })

  it('leaves the joining punctuation with the brand', () => {
    expect(remainder('Shwe Ba (Sanchaung)', 'Shwe Ba')).toBe('Sanchaung')
    expect(remainder('Shwe Ba - Sanchaung', 'Shwe Ba')).toBe('Sanchaung')
    expect(remainder('Shwe Ba, Ahlone', 'Shwe Ba')).toBe('Ahlone')
  })

  it('matches the brand the way groups do - case, punctuation and spacing aside', () => {
    expect(remainder('shwe ba (Ahlone)', 'Shwe-Ba')).toBe('Ahlone')
    expect(remainder('Shwe  Ba Sanchaung', 'Shwe Ba')).toBe('Sanchaung')
  })

  it('never splits inside a word', () => {
    expect(remainder('Shwe Bakery', 'Shwe Ba')).toBeNull()
  })
})
