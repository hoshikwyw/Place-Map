'use server'

import { revalidatePath } from 'next/cache'
import type { SuggestionStatus } from '@place-map/shared'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { errorMessage, flash } from '@/lib/flash'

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
  await flash('success', `Marked as ${status}`)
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
