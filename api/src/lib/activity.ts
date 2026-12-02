import type { ActivityRow } from '@place-map/shared'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fromPostgres } from './errors.js'

type LogRow = Omit<ActivityRow, 'place'>

/** Values per `in.(…)`, so a long page does not outgrow the URL. */
const CHUNK = 50
/** Rows per request: PostgREST gives no more than this however many are asked for. */
const PAGE = 1000

export function chunks<T>(values: T[]): T[][] {
  return Array.from({ length: Math.ceil(values.length / CHUNK) }, (_, index) =>
    values.slice(index * CHUNK, (index + 1) * CHUNK),
  )
}

/**
 * Every row of the writes these rows belong to, in the order the writes came.
 * All rows of one write share `at`: it is the transaction's own time, to the
 * microsecond.
 */
export async function completeWrites(supabase: SupabaseClient, rows: LogRow[]): Promise<LogRow[]> {
  const ats = [...new Set(rows.map((row) => row.at))]
  const byWrite = new Map<string, LogRow[]>(ats.map((at) => [at, []]))

  await Promise.all(
    chunks(ats).map(async (some) => {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('activity')
          .select('*')
          .in('at', some)
          .order('id', { ascending: false })
          .range(from, from + PAGE - 1)
        if (error) throw fromPostgres(error, 'list activity')
        for (const row of (data ?? []) as LogRow[]) byWrite.get(row.at)?.push(row)
        if ((data ?? []).length < PAGE) return
      }
    }),
  )
  return [...byWrite.values()].flat()
}

/** Which of these rows an undo was stamped with (0014_undo.sql). */
export async function undoneAmong(supabase: SupabaseClient, ids: number[]): Promise<Set<number>> {
  const undone = new Set<number>()
  await Promise.all(
    chunks(ids).map(async (some) => {
      const { data, error } = await supabase.from('activity').select('undo_of').in('undo_of', some)
      if (!error) for (const undo of data ?? []) undone.add(Number(undo.undo_of))
    }),
  )
  return undone
}
