/** PostgREST treats these as wildcards/separators inside a filter value. */
export const escapeLike = (value: string) => value.replace(/[%_,()*\\]/g, '')

/**
 * Text values as the list PostgREST's `in` takes, each quoted, with the quotes
 * and backslashes inside it escaped. supabase-js's own `.in()` quotes only for
 * commas and brackets and escapes nothing, so `"tea house"` matched tea house.
 */
export const inList = (values: readonly string[]): string =>
  `(${values.map((value) => `"${value.replace(/["\\]/g, '\\$&')}"`).join(',')})`
