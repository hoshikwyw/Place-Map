import { z } from 'zod'

/**
 * The activity log (db/migrations/0013_activity.sql): one row per changed row,
 * written by database triggers. Read by the dashboard through
 * GET /v1/admin/activity.
 */

/** The tables whose changes are recorded - and the values `?table=` accepts. */
export const ACTIVITY_TABLES = [
  'places',
  'brands',
  'categories',
  'amenities',
  'place_images',
  'reviews',
  'suggestions',
] as const

export type ActivityTable = (typeof ACTIVITY_TABLES)[number]

export type ActivityOp = 'insert' | 'update' | 'delete'

/** The most entries one page of the log returns. */
export const ACTIVITY_PAGE_MAX = 200

export interface ActivityRow {
  id: number
  /** When it happened. Every row of one statement has the same `at`. */
  at: string
  table_name: ActivityTable
  row_id: number
  op: ActivityOp
  /** The place it is about: the place itself, or the owner of a photo, review or suggestion. */
  place_id: number | null
  /** The row's own name when it happened: {"en": ...} - or a suggestion's text name. */
  name: Record<string, string> | string | null
  /** update: the changed columns' old values; delete: the whole row. */
  before: Record<string, unknown> | null
  /** update: the changed columns' new values; insert: the whole row. */
  after: Record<string, unknown> | null
  /**
   * The place as it is now, added by the API - null once it is deleted, in
   * which case `name` (for a place) is all that is left of it.
   */
  place: { id: number; slug: string; name: Record<string, string>; branch: Record<string, string> | null } | null
  /** Set on rows an undo wrote: the newest id of the entry it reversed (0014_undo.sql). */
  undo_of?: number | null
  /** Added by the API: an undo has reversed the entry this row belongs to. */
  undone?: boolean
}

/** One page of the log, newest first. `next` is the cursor for the page after, or null at the end. */
export interface ActivityPage {
  entries: ActivityRow[]
  next: number | null
}

/** The most log rows one undo reverses: a deleted place takes every photo and review with it. */
export const UNDO_MAX = 1000

/**
 * Undo one entry of the log: the ids of all its rows, as the dashboard
 * grouped them. They are reversed together, in one transaction, or not at all.
 */
export const UndoActivitySchema = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1, 'pick something to undo')
    .max(UNDO_MAX, `at most ${UNDO_MAX} rows at once`)
    .refine((ids) => new Set(ids).size === ids.length, 'an id is listed twice'),
})

export type UndoActivity = z.infer<typeof UndoActivitySchema>
