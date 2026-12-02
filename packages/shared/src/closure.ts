import { z } from 'zod'
import { LocalizedTextSchema, type Closure, type OpeningHours } from './domain'
import { isOpenAt, type OpenState } from './hours'

/**
 * "Closed for now": a place that is shut for a while - Thingyan, a renovation -
 * but still listed, so people learn that rather than find it gone.
 *
 * `reopens_on` is the first day it is open again, as a date where the place is.
 * On that day it is simply open again: nothing has to run and nobody has to
 * remember, because every client asks `activeClosure` instead of looking at
 * whether a closure is stored. Null means nobody knows yet.
 */

const RealDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2027-04-18')
  .refine((value) => {
    // 2027-02-31 parses, as the 3rd of March: only a date that survives the
    // round trip is one.
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }, 'is not a real date')

/** The longest note: it has to fit a Telegram caption beside everything else. */
export const CLOSURE_NOTE_MAX = 200

/** As stored and written: the note in every language. */
export const WriteClosureSchema = z.object({
  reopens_on: RealDateSchema.nullable().default(null),
  note: LocalizedTextSchema.refine(
    (note) => Object.values(note).every((text) => text.length <= CLOSURE_NOTE_MAX),
    `at most ${CLOSURE_NOTE_MAX} characters`,
  )
    .nullable()
    .default(null),
})

export type WriteClosure = z.infer<typeof WriteClosureSchema>

/** Today's date in a time zone, "2026-12-02". */
export function dateIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

/**
 * The closure if the place is closed for now at `now`, else null - including
 * one whose reopening day has come. Undefined is accepted because a copy saved
 * before closures existed has no such field.
 */
export function activeClosure<C extends { reopens_on: string | null }>(
  closure: C | null | undefined,
  now: Date,
  timeZone: string,
): C | null {
  if (!closure) return null
  // ISO dates compare as strings.
  return closure.reopens_on === null || closure.reopens_on > dateIn(timeZone, now) ? closure : null
}

export interface PlaceOpenState extends OpenState {
  /** Set when it is shut for a while rather than for the night. */
  closure: Closure | null
}

/**
 * Whether a place is open right now: a closure first, then its weekly hours.
 * Null when neither says anything.
 */
export function placeOpenAt(
  place: { opening_hours: OpeningHours | null; closure?: Closure | null },
  now: Date,
  timeZone: string,
): PlaceOpenState | null {
  const closure = activeClosure(place.closure, now, timeZone)
  if (closure) return { open: false, closesAt: null, closure }
  const state = isOpenAt(place.opening_hours, now, timeZone)
  return state && { ...state, closure: null }
}

const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  my: [
    'ဇန်နဝါရီ',
    'ဖေဖော်ဝါရီ',
    'မတ်',
    'ဧပြီ',
    'မေ',
    'ဇွန်',
    'ဇူလိုင်',
    'ဩဂုတ်',
    'စက်တင်ဘာ',
    'အောက်တိုဘာ',
    'နိုဝင်ဘာ',
    'ဒီဇင်ဘာ',
  ],
}

/**
 * A stored date as people say it: "18 Apr", "ဧပြီ 18 ရက်" - with the year only
 * when it is far enough off to be mistaken for this one. Spelled out here, not
 * by Intl: the app's engine and the Worker do not both carry Myanmar.
 */
export function closureDay(date: string, lang: string, now: Date): string {
  const [year, month, day] = date.split('-').map(Number)
  if (!year || !month || !day) return date
  const far = Date.UTC(year, month - 1, day) - now.getTime() > 300 * 86_400_000
  if (lang === 'my') return `${far ? `${year} ` : ''}${MONTHS.my[month - 1]} ${day} ရက်`
  return `${day} ${MONTHS.en[month - 1]}${far ? ` ${year}` : ''}`
}
