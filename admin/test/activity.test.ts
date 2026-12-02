import { describe, expect, it } from 'vitest'
import type { ActivityRow } from '@place-map/shared'
import { dayHeading, describe as describeGroup, fieldChanges, groupActivity, groupIds, plainSentence, undoQuestion, when, type Lookup } from '@/lib/activity'

const lookup: Lookup = {
  primary: 'en',
  categories: new Map([
    [1, 'Cafes'],
    [2, 'Bars'],
  ]),
  brands: new Map([[7, 'Shwe Ba']]),
  amenities: new Map([['wifi', 'Wi-Fi']]),
}

let nextId = 100
const tea = { id: 4, slug: 'tea-house', name: { en: 'Tea House' }, branch: null }

function row(partial: Partial<ActivityRow>): ActivityRow {
  return {
    id: nextId--,
    at: '2026-12-01T08:00:00.000Z',
    table_name: 'places',
    row_id: 4,
    op: 'update',
    place_id: 4,
    name: { en: 'Tea House' },
    before: null,
    after: null,
    place: tea,
    ...partial,
  }
}

const one = (rows: ActivityRow[]) => {
  const groups = groupActivity(rows)
  expect(groups).toHaveLength(1)
  return describeGroup(groups[0]!, lookup)
}

describe('grouping', () => {
  it('makes one entry of one write, and separate entries of separate writes', () => {
    const groups = groupActivity([
      row({ at: 'a', row_id: 1 }),
      row({ at: 'a', row_id: 2 }),
      row({ at: 'b', row_id: 3 }),
    ])
    expect(groups.map((group) => group.rows.length)).toEqual([2, 1])
  })

  it('heads a deleted place with the place, not with the photos that went with it', () => {
    const [group] = groupActivity([
      row({ at: 'x', op: 'delete', table_name: 'places', before: { name: { en: 'Tea House' } } }),
      row({ at: 'x', op: 'delete', table_name: 'place_images' }),
      row({ at: 'x', op: 'delete', table_name: 'place_images' }),
      row({ at: 'x', op: 'delete', table_name: 'reviews' }),
    ])
    expect(group!.table).toBe('places')
    expect(group!.extra).toHaveLength(3)
    expect(describeGroup(group!, lookup).note).toBe('with its 2 photos and 1 review')
  })

  it('folds a photo reorder - one write per photo - into one entry', () => {
    const groups = groupActivity([
      row({ at: '1', table_name: 'place_images', after: { sort_order: 10 } }),
      row({ at: '2', table_name: 'place_images', after: { sort_order: 20 } }),
      row({ at: '3', table_name: 'place_images', after: { sort_order: 30 } }),
    ])
    expect(groups).toHaveLength(1)
    expect(describeGroup(groups[0]!, lookup).sentence).toBe('Reordered the photos of {}')
  })
})

describe('sentences', () => {
  it('says hide and show plainly, one or many', () => {
    expect(one([row({ before: { is_active: true }, after: { is_active: false } })]).sentence).toBe('Hid {}')
    const many = one([
      row({ at: 'b', row_id: 1, after: { is_active: true } }),
      row({ at: 'b', row_id: 2, after: { is_active: true } }),
      row({ at: 'b', row_id: 3, after: { is_active: true } }),
    ])
    expect(many.sentence).toBe('Showed 3 places')
  })

  it('names the category places moved to, and the brand they joined', () => {
    expect(one([row({ after: { category_id: 2 } }), row({ after: { category_id: 2 } })]).sentence).toBe('Moved 2 places to Bars')
    expect(one([row({ after: { brand_id: 7, branch: null } })]).sentence).toBe('Made {} a branch of Shwe Ba')
    expect(one([row({ after: { brand_id: null, branch: null } })]).sentence).toBe('Took {} out of its brand')
  })

  it('lists what an edit changed, a language at a time', () => {
    const described = one([
      row({
        before: { phone: '09-1', name: { en: 'Tea House', my: 'က' }, is_active: true },
        after: { phone: '09-2', name: { en: 'Tea House', my: 'ခ' }, is_active: false },
      }),
    ])
    expect(described.sentence).toBe('Edited {}')
    expect(described.changes).toEqual([
      { label: 'Phone', from: '09-1', to: '09-2' },
      { label: 'Name (my)', from: 'က', to: 'ခ' },
      { label: 'Visible', from: 'shown', to: 'hidden' },
    ])
  })

  it('speaks of reviews and suggestions by their place', () => {
    expect(one([row({ table_name: 'reviews', after: { is_published: true } })]).sentence).toBe('Published a review of {}')
    expect(one([row({ table_name: 'suggestions', after: { status: 'done' } })]).sentence).toBe('Marked a suggestion about {} done')
    expect(
      one([row({ table_name: 'suggestions', place_id: null, place: null, name: 'Golden Tea', after: { status: 'new' } })]),
    ).toMatchObject({ sentence: 'Marked the suggestion of {} unread', subjects: [{ label: 'Golden Tea', href: null }] })
  })

  it('keeps what a deleted place had, and stops linking to it', () => {
    const described = one([
      row({
        op: 'delete',
        place: null,
        before: { id: 4, name: { en: 'Tea House' }, phone: '09-1', lat: 16.8, lng: 96.15, category_id: 1, search_text: 'x' },
      }),
    ])
    expect(described.sentence).toBe('Deleted place {}')
    expect(described.subjects).toEqual([{ label: 'Tea House (deleted)', href: null }])
    expect(described.had).toEqual([
      { label: 'Name (en)', value: 'Tea House' },
      { label: 'Phone', value: '09-1' },
      { label: 'Category', value: 'Cafes' },
      { label: 'Map pin', value: '16.80000, 96.15000' },
    ])
  })

  it('links a brand to its editor, and names it as it was once deleted', () => {
    expect(one([row({ table_name: 'brands', row_id: 7, place_id: null, place: null, name: { en: 'Shwe Ba' }, op: 'insert' })])).toMatchObject({
      sentence: 'Added brand {}',
      subjects: [{ label: 'Shwe Ba', href: '/brands/7' }],
    })
  })
})

describe('field changes', () => {
  it('shows a moved pin as one line', () => {
    expect(fieldChanges({ lat: 1, lng: 2 }, { lat: 1.5, lng: 2.5 }, lookup)).toEqual([
      { label: 'Map pin', from: '1.00000, 2.00000', to: '1.50000, 2.50000' },
    ])
  })

  it('writes hours, amenities and empties the way a person would', () => {
    expect(
      fieldChanges({ closure: null }, { closure: { reopens_on: '2027-04-18', note: { en: 'Thingyan' } } }, lookup),
    ).toEqual([{ label: 'Closed for now', from: '—', to: 'until 18 Apr 2027: Thingyan' }])
    const changes = fieldChanges(
      { opening_hours: null, amenities: [], website: null },
      { opening_hours: { mon: [['09:00', '17:00']], sun: [] }, amenities: ['wifi', 'outdoor_seating'], website: 'https://x.test' },
      lookup,
    )
    expect(changes).toEqual([
      { label: 'Opening hours', from: '—', to: 'Mon 09:00–17:00 · Sun closed' },
      { label: 'Amenities', from: '—', to: 'Wi-Fi, outdoor seating' },
      { label: 'Website', from: '—', to: 'https://x.test' },
    ])
  })
})

describe('time', () => {
  const now = new Date('2026-12-01T10:00:00Z') // 16:30 in Yangon

  it('is relative while recent', () => {
    expect(when('2026-12-01T09:59:50Z', now)).toBe('just now')
    expect(when('2026-12-01T09:55:00Z', now)).toBe('5 minutes ago')
    expect(when('2026-12-01T07:00:00Z', now)).toBe('3 hours ago')
    expect(when('2026-11-20T07:00:00Z', now)).toBe('20 Nov 2026')
  })

  it('counts days where the places are', () => {
    // 17:40 UTC on 30 Nov is already 1 Dec in Yangon (+06:30).
    expect(dayHeading('2026-11-30T17:40:00Z', now)).toBe('Today')
    expect(dayHeading('2026-11-30T10:00:00Z', now)).toBe('Yesterday')
  })
})

describe('undo', () => {
  it('hands over every row of an entry, cascaded ones included', () => {
    const [group] = groupActivity([
      row({ id: 50, at: 'x', op: 'delete' }),
      row({ id: 49, at: 'x', op: 'delete', table_name: 'place_images' }),
    ])
    expect(groupIds(group!)).toEqual([50, 49])
  })

  it('knows an entry already undone, and one that is itself an undo', () => {
    const [undone, isUndo] = groupActivity([
      row({ at: 'a', undone: true }),
      row({ at: 'b', undo_of: 12 }),
    ])
    expect(undone).toMatchObject({ undone: true, isUndo: false })
    expect(isUndo).toMatchObject({ undone: false, isUndo: true })
  })

  it('says closed and reopened, for one place or many', () => {
    const closure = { reopens_on: '2027-04-18', note: { en: 'Thingyan' } }
    expect(one([row({ after: { closure } }), row({ row_id: 5, after: { closure } })]).sentence).toBe('Closed 2 places until 18 Apr 2027')
    expect(one([row({ after: { closure: { reopens_on: null, note: null } } })]).sentence).toBe('Closed {} for now')
    expect(one([row({ before: { closure }, after: { closure: null } })]).sentence).toBe('Reopened {}')
  })

  it('keeps the undo of a photo reorder apart from the reorder, so it can be redone', () => {
    const photo = { table_name: 'place_images', after: { sort_order: 10 } } as const
    const groups = groupActivity([
      row({ ...photo, at: 'c', undo_of: 50 }),
      row({ ...photo, at: 'c', undo_of: 50 }),
      row({ ...photo, at: 'b', undone: true }),
      row({ ...photo, at: 'a' }),
    ])
    expect(groups.map(({ isUndo, undone, rows }) => [isUndo, undone, rows.length])).toEqual([
      [true, false, 2],
      [false, true, 2],
    ])
    // Told apart from a deletion or an edit all the same.
    expect(describeGroup(groups[0]!, lookup).sentence).toBe('Reordered the photos of {}')
  })

  it('asks first only when undoing deletes something', () => {
    const ask = (partial: Partial<ActivityRow>) => {
      const [group] = groupActivity([row(partial)])
      return undoQuestion(group!, describeGroup(group!, lookup))
    }
    expect(ask({ op: 'insert' })).toEqual({
      title: 'Undo adding Tea House?',
      message: 'This deletes Tea House again, with any photos and reviews it has. You can redo it afterwards.',
    })
    expect(ask({ op: 'insert', table_name: 'place_images' })).toBeUndefined()
    expect(ask({ op: 'delete' })).toBeUndefined()
    expect(ask({ after: { is_active: false } })).toBeUndefined()
  })

  it('fills the subject into the sentence for the toast', () => {
    const [group] = groupActivity([row({ after: { is_active: false } })])
    expect(plainSentence(describeGroup(group!, lookup))).toBe('Hid Tea House')
  })
})
