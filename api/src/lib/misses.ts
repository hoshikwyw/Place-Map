import type { Context } from 'hono'
import { db } from '../db.js'
import type { AppBindings } from '../types.js'

export type MissVia = 'search' | 'assistant'

/**
 * Counts a search that found nothing (db/migrations/0015_search_misses.sql),
 * after the answer has gone: nobody waits for it, and it can never fail the
 * search. Only the words are kept - not who asked, nor from where.
 *
 * Each place that answers a search decides what a miss is; the function only
 * counts. It lower-cases and trims, so the term goes as typed.
 */
export function recordMiss(c: Context<AppBindings>, term: string, via: MissVia): void {
  const work = Promise.resolve(
    db(c.env).rpc('record_search_miss', { miss_term: term, miss_via: via }),
  ).then(
    ({ error }) => {
      // Before 0015 has run the function is missing; the search is unaffected.
      if (error) console.error('record_search_miss failed', error.message)
    },
    (error: unknown) => console.error('record_search_miss failed', error),
  )

  try {
    c.executionCtx.waitUntil(work)
  } catch {
    // No execution context (a plain Hono test): the promise runs on its own.
  }
}
