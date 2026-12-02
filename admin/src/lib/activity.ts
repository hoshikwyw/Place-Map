import type { ActivityOp, ActivityRow, ActivityTable } from '@place-map/shared'

/**
 * Turns the activity log's raw rows (one per changed row, written by the
 * database - db/migrations/0013_activity.sql) into what a person reads:
 * "Hid 3 places", "Edited Tea House: Phone 09-1 → 09-2".
 *
 * Two steps, both pure so they can be tested without a server:
 *   groupActivity - rows of one write become one entry
 *   describe      - an entry becomes a sentence, its subjects and its changes
 */

// ------------------------------------------------------------------ grouping

export interface ActivityGroup {
  /** The newest row's id: stable, so a React key. */
  key: number
  at: string
  table: ActivityTable
  op: ActivityOp
  /** The rows the sentence is about. */
  rows: ActivityRow[]
  /** What went with them: a deleted place's photos and reviews. */
  extra: ActivityRow[]
  /** An undo has reversed this entry: it can no longer be undone. */
  undone: boolean
  /** This entry is itself an undo (its rows carry undo_of). */
  isUndo: boolean
}

/** When one write touched several tables, which one the line is about. */
const PRIORITY: ActivityTable[] = ['places', 'brands', 'categories', 'amenities', 'reviews', 'suggestions', 'place_images']

/**
 * Rows arrive newest first. All rows of one statement share `at` (it is the
 * transaction's time), so a bulk hide of five places, or a place deleted with
 * its photos, is one entry. Reordering photos is one write per photo, so
 * neighbouring reorders of the same place are folded together too. Not an
 * undo of one: that is a single write already, and folded into what it undid
 * there would be nothing left to press Redo on.
 */
export function groupActivity(rows: ActivityRow[]): ActivityGroup[] {
  const writes: ActivityRow[][] = []
  for (const row of rows) {
    const last = writes[writes.length - 1]
    if (last && last[0]!.at === row.at) last.push(row)
    else writes.push([row])
  }

  const groups: ActivityGroup[] = []
  for (const write of writes) {
    const table = PRIORITY.find((candidate) => write.some((row) => row.table_name === candidate)) ?? write[0]!.table_name
    const lead = write.find((row) => row.table_name === table)!
    const main = write.filter((row) => row.table_name === table && row.op === lead.op)
    const group: ActivityGroup = {
      key: write[0]!.id,
      at: write[0]!.at,
      table,
      op: lead.op,
      rows: main,
      extra: write.filter((row) => !main.includes(row)),
      undone: write.some((row) => row.undone === true),
      isUndo: write.some((row) => row.undo_of != null),
    }

    const previous = groups[groups.length - 1]
    if (previous && !previous.isUndo && !group.isUndo && isReorder(previous) && isReorder(group) && previous.rows[0]!.place_id === group.rows[0]!.place_id) {
      previous.rows.push(...group.rows)
      previous.undone ||= group.undone
      continue
    }
    groups.push(group)
  }
  return groups
}

/** Every row of the entry - what an undo is handed, so it all comes back together. */
export const groupIds = (group: ActivityGroup): number[] => [...group.rows, ...group.extra].map((row) => row.id)

function isReorder(group: ActivityGroup): boolean {
  return (
    group.table === 'place_images' &&
    group.op === 'update' &&
    group.extra.length === 0 &&
    group.rows.every((row) => Object.keys(row.after ?? {}).every((key) => key === 'sort_order'))
  )
}

// ---------------------------------------------------------------- describing

/** What the entry names: a link while it still exists. */
export interface Subject {
  label: string
  href: string | null
}

export interface FieldChange {
  label: string
  from: string
  to: string
}

export interface Described {
  /**
   * The sentence. `{}` marks where the one subject goes ("Hid {}"); without it
   * the subjects are listed after the sentence ("Hid 3 places").
   */
  sentence: string
  subjects: Subject[]
  /** An update of one row: each field, before and after. */
  changes: FieldChange[]
  /** A deletion of one row: what it had, so it can be typed back in. */
  had: { label: string; value: string }[]
  /** What went with it: "with 2 photos and 1 review". */
  note?: string
  tone: 'add' | 'edit' | 'remove'
}

/** Names for ids that only the dashboard knows how to resolve. */
export interface Lookup {
  primary: string
  categories: Map<number, string>
  brands: Map<number, string>
  amenities: Map<string, string>
}

const NOUNS: Record<ActivityTable, [string, string]> = {
  places: ['place', 'places'],
  brands: ['brand', 'brands'],
  categories: ['category', 'categories'],
  amenities: ['amenity', 'amenities'],
  place_images: ['photo', 'photos'],
  reviews: ['review', 'reviews'],
  suggestions: ['suggestion', 'suggestions'],
}

export const count = (table: ActivityTable, n: number) => `${n} ${NOUNS[table][n === 1 ? 0 : 1]}`

/** `name` as recorded, in the dashboard's first language. */
function nameOf(value: ActivityRow['name'] | unknown, primary: string): string | null {
  if (typeof value === 'string') return value || null
  if (value && typeof value === 'object') {
    const names = value as Record<string, string>
    return names[primary] || Object.values(names).find(Boolean) || null
  }
  return null
}

/** The place an entry is about, now - or as it was, once deleted. */
function placeSubject(row: ActivityRow, primary: string): Subject {
  if (row.place) {
    const name = nameOf(row.place.name, primary) ?? row.place.slug
    const branch = nameOf(row.place.branch, primary)
    return { label: branch ? `${name} · ${branch}` : name, href: `/places/${row.place.id}` }
  }
  const was = row.table_name === 'places' ? nameOf(row.name, primary) ?? nameOf(row.before?.name, primary) : null
  return { label: was ? `${was} (deleted)` : 'a deleted place', href: null }
}

const EDIT_PATH: Partial<Record<ActivityTable, string>> = {
  brands: '/brands',
  categories: '/categories',
  amenities: '/amenities',
}

function subjectOf(row: ActivityRow, lookup: Lookup): Subject {
  switch (row.table_name) {
    case 'places':
    case 'place_images':
    case 'reviews':
      return placeSubject(row, lookup.primary)
    case 'suggestions':
      if (row.place_id != null) return placeSubject(row, lookup.primary)
      // A suggestion of a place not in the directory: what the visitor called it.
      return { label: nameOf(row.name, lookup.primary) ?? nameOf(row.before?.name, lookup.primary) ?? 'a new place', href: null }
    default: {
      const label = nameOf(row.name, lookup.primary) ?? `#${row.row_id}`
      return row.op === 'delete' ? { label, href: null } : { label, href: `${EDIT_PATH[row.table_name]}/${row.row_id}` }
    }
  }
}

/** Each subject once, in order. */
function unique(subjects: Subject[]): Subject[] {
  const seen = new Set<string>()
  return subjects.filter((subject) => {
    const key = `${subject.href}|${subject.label}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Every column changed by any row of the group. */
function changedKeys(group: ActivityGroup): Set<string> {
  return new Set(group.rows.flatMap((row) => Object.keys(row.after ?? {})))
}

/** The one value every row changed `key` to, or undefined when they differ. */
function sameAfter(group: ActivityGroup, key: string): unknown {
  const values = new Set(group.rows.map((row) => JSON.stringify(row.after?.[key] ?? null)))
  return values.size === 1 ? JSON.parse([...values][0]!) : undefined
}

const onlyChanged = (keys: Set<string>, ...allowed: string[]) =>
  keys.size > 0 && [...keys].every((key) => allowed.includes(key))

export function describe(group: ActivityGroup, lookup: Lookup): Described {
  const n = group.rows.length
  const one = n === 1
  const subjects = unique(group.rows.map((row) => subjectOf(row, lookup)))
  const keys = changedKeys(group)
  const tone: Described['tone'] = group.op === 'insert' ? 'add' : group.op === 'delete' ? 'remove' : 'edit'
  const base = { subjects, changes: [] as FieldChange[], had: [] as { label: string; value: string }[], tone }
  const row = group.rows[0]!
  const changes = one && group.op === 'update' ? fieldChanges(row.before ?? {}, row.after ?? {}, lookup) : []
  const had = one && group.op === 'delete' ? fieldsOf(row.before ?? {}, lookup) : []

  switch (group.table) {
    case 'reviews': {
      const what = one ? 'a review of {}' : count('reviews', n)
      if (group.op === 'delete') return { ...base, sentence: `Deleted ${what}`, had }
      const published = sameAfter(group, 'is_published')
      if (published === true) return { ...base, sentence: `Published ${what}`, tone: 'add' }
      if (published === false) return { ...base, sentence: `Hid ${what}`, tone: 'remove' }
      return { ...base, sentence: `Changed ${what}`, changes }
    }

    case 'suggestions': {
      const what = one ? (row.place_id != null ? 'a suggestion about {}' : 'the suggestion of {}') : count('suggestions', n)
      if (group.op === 'delete') return { ...base, sentence: `Deleted ${what}`, had }
      const status = sameAfter(group, 'status')
      if (typeof status === 'string') {
        const word = status === 'new' ? 'unread' : status
        return { ...base, sentence: `Marked ${what} ${word}`, tone: status === 'new' ? 'edit' : 'add' }
      }
      return { ...base, sentence: `Changed ${what}`, changes }
    }

    case 'place_images': {
      const photos = one ? 'a photo' : count('place_images', n)
      const ofOne = subjects.length === 1
      if (group.op === 'insert') return { ...base, sentence: ofOne ? `Added ${photos} to {}` : `Added ${photos}` }
      if (group.op === 'delete') return { ...base, sentence: ofOne ? `Removed ${photos} from {}` : `Removed ${photos}` }
      if (isReorder(group)) return { ...base, sentence: ofOne ? 'Reordered the photos of {}' : 'Reordered photos' }
      return { ...base, sentence: ofOne ? `Changed ${photos} of {}` : `Changed ${photos}`, changes }
    }

    default: {
      // places, brands, categories, amenities: things with names of their own.
      const what = one ? '{}' : count(group.table, n)
      const noun = NOUNS[group.table][0]
      if (group.op === 'insert') return { ...base, sentence: one ? `Added ${noun} {}` : `Added ${what}` }
      if (group.op === 'delete') {
        return { ...base, sentence: one ? `Deleted ${noun} {}` : `Deleted ${what}`, had, note: cascaded(group) }
      }

      if (onlyChanged(keys, 'is_active')) {
        const shown = sameAfter(group, 'is_active')
        if (shown === false) return { ...base, sentence: `Hid ${what}`, tone: 'remove' }
        if (shown === true) return { ...base, sentence: `Showed ${what}`, tone: 'add' }
      }
      if (group.table === 'places' && onlyChanged(keys, 'closure')) {
        const to = sameAfter(group, 'closure') as { reopens_on?: string | null } | null | undefined
        if (to === null) return { ...base, sentence: `Reopened ${what}`, tone: 'add', changes }
        if (to) return { ...base, sentence: `Closed ${what} ${to.reopens_on ? `until ${dateText(to.reopens_on)}` : 'for now'}`, tone: 'remove', changes }
      }
      if (group.table === 'places' && onlyChanged(keys, 'category_id')) {
        const to = sameAfter(group, 'category_id')
        if (typeof to === 'number') return { ...base, sentence: `Moved ${what} to ${lookup.categories.get(to) ?? `category #${to}`}` }
      }
      if (group.table === 'places' && keys.has('brand_id') && onlyChanged(keys, 'brand_id', 'branch')) {
        const to = sameAfter(group, 'brand_id')
        if (to === null) return { ...base, sentence: one ? 'Took {} out of its brand' : `Took ${what} out of their brand` }
        if (typeof to === 'number') {
          const brand = lookup.brands.get(to) ?? `brand #${to}`
          return { ...base, sentence: one ? `Made {} a branch of ${brand}` : `Made ${what} branches of ${brand}`, changes }
        }
      }
      return { ...base, sentence: one ? 'Edited {}' : `Edited ${what}`, changes }
    }
  }
}

/** "with its 2 photos and 1 review" - what a deleted place took with it. */
function cascaded(group: ActivityGroup): string | undefined {
  const deleted = group.extra.filter((row) => row.op === 'delete')
  const parts = (['place_images', 'reviews'] as const)
    .map((table) => [table, deleted.filter((row) => row.table_name === table).length] as const)
    .filter(([, n]) => n > 0)
    .map(([table, n]) => count(table, n))
  if (parts.length === 0) return undefined
  return `with ${group.rows.length === 1 ? 'its ' : 'their '}${parts.join(' and ')}`
}

// -------------------------------------------------------------------- fields

const LABELS: Record<string, string> = {
  name: 'Name',
  branch: 'Branch name',
  description: 'Description',
  slug: 'Web address',
  address: 'Address',
  phone: 'Phone',
  website: 'Website',
  links: 'Links',
  opening_hours: 'Opening hours',
  closure: 'Closed for now',
  category_id: 'Category',
  brand_id: 'Brand',
  is_active: 'Visible',
  is_published: 'Published',
  sort_order: 'Order',
  price_level: 'Price level',
  price_min: 'Lowest price',
  price_max: 'Highest price',
  amenities: 'Amenities',
  icon: 'Icon',
  icon_image: 'Icon picture',
  logo: 'Logo',
  status: 'Status',
  rating: 'Stars',
  comment: 'Comment',
  author: 'Name',
  note: 'Message',
  contact: 'Contact',
  kind: 'Kind',
  storage_path: 'File',
  place_id: 'Place',
}

/** Recorded, but nothing a person needs to read. */
const QUIET = new Set(['id', 'created_at', 'updated_at', 'search_text', 'rating_count', 'telegram_file_id', 'width', 'height', 'lang'])

const EMPTY = '—'
const MAX = 140

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > MAX ? `${flat.slice(0, MAX - 1)}…` : flat || EMPTY
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

function hoursText(value: unknown): string {
  if (!value || typeof value !== 'object') return EMPTY
  const week = value as Record<string, [string, string][] | undefined>
  return DAYS.filter((day) => day in week)
    .map((day) => {
      const spans = week[day] ?? []
      const label = day.charAt(0).toUpperCase() + day.slice(1)
      return `${label} ${spans.length ? spans.map(([open, close]) => `${open}–${close}`).join(', ') : 'closed'}`
    })
    .join(' · ')
}

/** A stored date, "2027-04-18", as "18 Apr 2027". */
export const dateText = (date: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(date))

/** "until 18 Apr 2027: Closed for Thingyan" */
function closureText(value: unknown): string {
  if (!value || typeof value !== 'object') return EMPTY
  const { reopens_on: reopens, note } = value as { reopens_on?: unknown; note?: Record<string, string> | null }
  const until =
    typeof reopens === 'string'
      ? `until ${dateText(reopens)}`
      : 'no reopening date'
  const why = Object.values(note ?? {}).join(' / ')
  return why ? `${until}: ${why}` : until
}

/** One stored value, as a person would write it. */
export function formatValue(key: string, value: unknown, lookup: Lookup): string {
  if (value === null || value === undefined || value === '') return EMPTY
  switch (key) {
    case 'is_active':
      return value ? 'shown' : 'hidden'
    case 'is_published':
      return value ? 'published' : 'hidden'
    case 'status':
      return value === 'new' ? 'unread' : String(value)
    case 'category_id':
      return lookup.categories.get(Number(value)) ?? `#${value}`
    case 'brand_id':
      return lookup.brands.get(Number(value)) ?? `#${value}`
    case 'price_level':
      return '$'.repeat(Number(value)) || EMPTY
    case 'opening_hours':
      return clip(hoursText(value))
    case 'closure':
      return clip(closureText(value))
    case 'rating':
      return `${'★'.repeat(Number(value))}`
    case 'amenities':
      return Array.isArray(value) && value.length
        ? clip(value.map((slug) => lookup.amenities.get(String(slug)) ?? String(slug).replace(/_/g, ' ')).join(', '))
        : EMPTY
    case 'links':
      return Array.isArray(value) && value.length
        ? clip(value.map((link) => (link && typeof link === 'object' ? String((link as { url?: unknown }).url ?? '') : String(link))).join(', '))
        : EMPTY
  }
  if (typeof value === 'string') return clip(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return clip(JSON.stringify(value))
}

const isLocalized = (value: unknown): value is Record<string, string> =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string')

/** Before and after, one line per field - a translation per language, the map pin as one. */
export function fieldChanges(before: Record<string, unknown>, after: Record<string, unknown>, lookup: Lookup): FieldChange[] {
  const changes: FieldChange[] = []
  for (const key of Object.keys(after)) {
    // The pin is one thing to a person: added below, as one line.
    if (QUIET.has(key) || key === 'lat' || key === 'lng') continue
    const from = before[key]
    const to = after[key]
    const label = LABELS[key] ?? key

    // name: {en, my} - only the languages that changed, each on its own line.
    const localized = (isLocalized(from) || from == null) && (isLocalized(to) || to == null) && (from != null || to != null)
    if (localized) {
      const was = (from ?? {}) as Record<string, string>
      const now = (to ?? {}) as Record<string, string>
      for (const lang of [...new Set([...Object.keys(was), ...Object.keys(now)])]) {
        if ((was[lang] ?? '') === (now[lang] ?? '')) continue
        changes.push({ label: `${label} (${lang})`, from: clip(was[lang] ?? ''), to: clip(now[lang] ?? '') })
      }
      continue
    }
    changes.push({ label, from: formatValue(key, from, lookup), to: formatValue(key, to, lookup) })
  }

  if ('lat' in after || 'lng' in after) {
    const pin = (row: Record<string, unknown>, other: Record<string, unknown>) => {
      const lat = 'lat' in row ? row.lat : other.lat
      const lng = 'lng' in row ? row.lng : other.lng
      return lat == null || lng == null ? EMPTY : `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`
    }
    // Only one half may have changed; the other is the same on both sides and
    // not recorded, so it reads as unknown rather than as a wrong number.
    if ('lat' in after && 'lng' in after) changes.unshift({ label: 'Map pin', from: pin(before, {}), to: pin(after, {}) })
    else for (const key of ['lat', 'lng'] as const) {
      if (key in after) changes.unshift({ label: key === 'lat' ? 'Latitude' : 'Longitude', from: formatValue(key, before[key], lookup), to: formatValue(key, after[key], lookup) })
    }
  }
  return changes
}

/** Everything a deleted row had that is worth keeping, in the order of LABELS. */
export function fieldsOf(row: Record<string, unknown>, lookup: Lookup): { label: string; value: string }[] {
  const fields: { label: string; value: string }[] = []
  const keys = Object.keys(row).sort((a, b) => order(a) - order(b))
  for (const key of keys) {
    if (QUIET.has(key) || key === 'lat' || key === 'lng' || key === 'place_id') continue
    const value = row[key]
    if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue
    if (isLocalized(value)) {
      for (const [lang, text] of Object.entries(value)) if (text) fields.push({ label: `${LABELS[key] ?? key} (${lang})`, value: clip(text) })
      continue
    }
    fields.push({ label: LABELS[key] ?? key, value: formatValue(key, value, lookup) })
  }
  if (row.lat != null && row.lng != null) {
    fields.push({ label: 'Map pin', value: `${Number(row.lat).toFixed(5)}, ${Number(row.lng).toFixed(5)}` })
  }
  return fields
}

const ORDER = Object.keys(LABELS)
const order = (key: string) => {
  const index = ORDER.indexOf(key)
  return index === -1 ? ORDER.length : index
}

// ---------------------------------------------------------------------- time

/** The places' own zone, as the API's "open now" uses. */
export const TIME_ZONE = 'Asia/Yangon'

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/** "just now", "5 minutes ago", "yesterday", then a date. */
export function when(at: string, now = new Date()): string {
  const seconds = Math.round((now.getTime() - new Date(at).getTime()) / 1000)
  if (seconds < 45) return 'just now'
  if (seconds < 3600) return relative.format(-Math.round(seconds / 60), 'minute')
  if (seconds < 86_400) return relative.format(-Math.round(seconds / 3600), 'hour')
  const days = dayNumber(now) - dayNumber(new Date(at))
  if (days === 1) return 'yesterday'
  if (days < 7) return relative.format(-days, 'day')
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TIME_ZONE }).format(new Date(at))
}

/** The full time, for a tooltip: "1 Dec 2026, 14:05". */
export function exactTime(at: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  }).format(new Date(at))
}

/** Days since the epoch in TIME_ZONE - so "yesterday" means yesterday where the places are. */
function dayNumber(date: Date): number {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(date)
    .split('-')
    .map(Number)
  return Math.floor(Date.UTC(y!, m! - 1, d!) / 86_400_000)
}

/** A day heading for the full log: "Today", "Yesterday", "Mon 30 Nov". */
export function dayHeading(at: string, now = new Date()): string {
  const days = dayNumber(now) - dayNumber(new Date(at))
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(days > 300 ? { year: 'numeric' } : {}),
    timeZone: TIME_ZONE,
  }).format(new Date(at))
}

// ---------------------------------------------------------------------- undo

/** The sentence with its subject filled in: "Hid Tea House" - for a toast or a question. */
export function plainSentence(described: Described): string {
  const [head, tail] = described.sentence.split('{}')
  if (tail === undefined) return described.sentence
  return `${head}${described.subjects.map((subject) => subject.label).join(', ')}${tail}`
}

/**
 * The question to ask before an undo, or undefined when it can go ahead.
 * Undoing an add deletes the thing - and whatever was added to it since - so
 * that one is asked about. Every other undo puts back what was there, and can
 * itself be undone.
 */
export function undoQuestion(group: ActivityGroup, described: Described): { title: string; message: string } | undefined {
  if (group.op !== 'insert' || group.table === 'place_images') return undefined
  const what = described.subjects.map((subject) => subject.label).join(', ')
  return {
    title: `Undo adding ${what}?`,
    message:
      group.table === 'places'
        ? `This deletes ${what} again, with any photos and reviews it has. You can redo it afterwards.`
        : `This deletes ${what} again. You can redo it afterwards.`,
  }
}
