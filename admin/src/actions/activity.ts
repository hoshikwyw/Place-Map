'use server'

import { revalidatePath } from 'next/cache'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { errorMessage, flash } from '@/lib/flash'

/**
 * The Undo on an activity entry. The database does the work in one
 * transaction (db/migrations/0014_undo.sql) and refuses, in words meant for a
 * person, anything it cannot put back safely - those words become the toast.
 *
 * `what` is the entry's own sentence ("Hid 3 places"), only ever shown back in
 * the toast; nothing is decided by it.
 */
export async function undoEntry(ids: number[], what: string, redo = false): Promise<void> {
  await requireSession()
  try {
    await api.undoActivity(ids)
  } catch (error) {
    await flash('error', errorMessage(error, redo ? 'Could not redo that' : 'Could not undo that'))
    return
  }
  await flash('success', redo ? 'Redone' : 'Undone', what.slice(0, 160))
  // Anything may have come back or gone: every screen, and the nav counts.
  revalidatePath('/', 'layout')
}
