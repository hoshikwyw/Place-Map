import { z } from 'zod'

/**
 * Searches that found nothing (db/migrations/0015_search_misses.sql): one row
 * per term, counted. Recorded by /v1/search and /v1/assistant; read and
 * cleared by the dashboard through /v1/admin/search-misses.
 */

/** The database keeps a term to this many characters. */
export const SEARCH_MISS_TERM_MAX = 100

/** The most the dashboard reads, or clears, at once. */
export const SEARCH_MISSES_MAX = 100

export interface SearchMiss {
  term: string
  /** From the website's and the app's search boxes. */
  search_count: number
  /** From the website's chat panel and the Telegram bot. */
  assistant_count: number
  total: number
  first_at: string
  last_at: string
}

/**
 * Take terms off the list: `ignore: false` when they are dealt with (missed
 * again, they come back), `ignore: true` for ones never worth showing.
 */
/** What GET /v1/admin/search-misses answers: one page of the list, and its length. */
export interface SearchMissList {
  terms: SearchMiss[]
  total: number
}

export const DismissSearchMissesSchema = z.object({
  terms: z
    .array(z.string().min(1).max(SEARCH_MISS_TERM_MAX))
    .min(1, 'pick a search')
    .max(SEARCH_MISSES_MAX, `at most ${SEARCH_MISSES_MAX} at once`),
  ignore: z.boolean().default(false),
})

export type DismissSearchMisses = z.infer<typeof DismissSearchMissesSchema>
