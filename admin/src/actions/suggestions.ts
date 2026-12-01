'use server'

import { revalidatePath } from 'next/cache'
import type { SuggestionStatus } from '@place-map/shared'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { errorMessage, fail, flash } from '@/lib/flash'
import { idsOf, plural } from '@/lib/bulk'
import type { ActionState } from './auth'

/** The toast for a status change, in the inbox's own words (its tab names). */
const MARKED: Record<SuggestionStatus, (what: string) => string> = {
  done: (what) => `Marked ${what} as acted on`,
  ignored: (what) => `Ignored ${what}`,
  new: (what) => `Marked ${what} as unread`,
}

const isStatus = (value: unknown): value is SuggestionStatus => value === 'done' || value === 'ignored' || value === 'new'

/**
 * Dealing with what visitors sent in.
 *
 * There is no form here and nothing to validate: the only decision is whether
 * a message has been acted on. Everything else about the row is what somebody
 * typed, and an editor who could edit it would be editing the evidence.
 */

export async function mark(id: number, status: SuggestionStatus): Promise<void> {
  await requireSession()
  try {
    await api.markSuggestion(id, status)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not update the suggestion'))
    return
  }
  await flash('success', MARKED[status]('the suggestion'))
  revalidatePath('/suggestions')
  // The unread count sits in the dashboard nav, on every page.
  revalidatePath('/', 'layout')
}

export async function remove(id: number): Promise<void> {
  await requireSession()

  // Offered, but not the obvious button: 'ignored' keeps the record of what
  // was already considered, so the same suggestion is not weighed twice.
  try {
    await api.deleteSuggestion(id)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not delete the suggestion'))
    return
  }
  await flash('success', 'Suggestion deleted')
  revalidatePath('/suggestions')
  revalidatePath('/', 'layout')
}

/**
 * The bulk bar on the suggestions inbox: one status for every suggestion
 * ticked, or delete them, in one request.
 */
export async function bulkSuggestions(_state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const ids = idsOf(form)
  if (ids.length === 0) return fail('Tick at least one suggestion first')

  const op = form.get('op')
  let message: string
  try {
    if (isStatus(op)) {
      const { updated } = await api.markSuggestions(ids, op)
      message = MARKED[op](plural(updated.length, 'suggestion'))
    } else if (op === 'delete') {
      const { deleted } = await api.deleteSuggestions(ids)
      message = `Deleted ${plural(deleted.length, 'suggestion')}`
    } else {
      return fail('Unknown change')
    }
  } catch (error) {
    return fail(errorMessage(error, 'Could not change those suggestions'))
  }

  revalidatePath('/suggestions')
  revalidatePath('/', 'layout')
  await flash('success', message)
  return { done: Date.now() }
}
