import { z } from 'zod'
import { SUGGESTION_STATUSES } from './suggestions'

/**
 * The dashboard's two inboxes - reviews and suggestions - changed several rows
 * at a time. Shared by the API, which validates, and the dashboard, which sends.
 */

/** The most rows one bulk change touches: the whole of either inbox as listed (both cap at 200). */
export const BULK_INBOX_MAX = 200

/** A list of row ids: at least one, no repeats, bounded. */
export const InboxIdsSchema = z
  .array(z.number().int().positive())
  .min(1, 'pick at least one')
  .max(BULK_INBOX_MAX, `at most ${BULK_INBOX_MAX} at once`)
  .refine((ids) => new Set(ids).size === ids.length, 'an id is listed twice')

/** Publish or hide several reviews. Still the only thing an editor decides about one. */
export const BulkUpdateReviewsSchema = z.object({
  ids: InboxIdsSchema,
  is_published: z.boolean(),
})

export type BulkUpdateReviews = z.infer<typeof BulkUpdateReviewsSchema>

/** Mark several suggestions acted on, ignored, or unread again. */
export const BulkUpdateSuggestionsSchema = z.object({
  ids: InboxIdsSchema,
  status: z.enum(SUGGESTION_STATUSES),
})

export type BulkUpdateSuggestions = z.infer<typeof BulkUpdateSuggestionsSchema>

/**
 * The place a review or suggestion is about, as the admin lists return it
 * alongside the row: enough to name it and show its photo, without the
 * dashboard loading every place in the directory to look one name up.
 */
export interface InboxPlace {
  id: number
  slug: string
  name: Record<string, string>
  branch: Record<string, string> | null
  images: { storage_path: string; sort_order: number }[]
}
