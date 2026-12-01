'use server'

import { revalidatePath } from 'next/cache'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { errorMessage, fail, flash } from '@/lib/flash'
import { idsOf, plural } from '@/lib/bulk'
import type { ActionState } from './auth'

/**
 * Deciding what visitors get to see.
 *
 * There is nothing to edit here and no form: the words are what somebody
 * wrote, and an editor who could change them would be publishing their own
 * opinion under a visitor's name. The only decision is whether it is visible.
 *
 * Publishing moves the place's rating - a database trigger recomputes it from
 * the published reviews - so these are the two actions in the dashboard that
 * change what the directory says about a place without touching the place.
 */

export async function publish(id: number, isPublished: boolean): Promise<void> {
  await requireSession()
  try {
    await api.setReviewPublished(id, isPublished)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not update the review'))
    return
  }
  await flash('success', isPublished ? 'Review published' : 'Review hidden')

  revalidatePath('/reviews')
  revalidatePath('/places')
  // The waiting count sits in the nav, on every page.
  revalidatePath('/', 'layout')
}

export async function remove(id: number): Promise<void> {
  await requireSession()

  // Offered, but hiding is the better answer: it keeps the record of what was
  // written and already judged, so the same review is not weighed twice.
  try {
    await api.deleteReview(id)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not delete the review'))
    return
  }
  await flash('success', 'Review deleted')

  revalidatePath('/reviews')
  revalidatePath('/places')
  revalidatePath('/', 'layout')
}

/**
 * The bulk bar on the reviews inbox: publish, hide or delete every review
 * ticked, in one request. Mostly for a run of spam, or a morning's queue that
 * is all fine.
 */
export async function bulkReviews(_state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const ids = idsOf(form)
  if (ids.length === 0) return fail('Tick at least one review first')

  const op = form.get('op')
  let message: string
  try {
    if (op === 'publish' || op === 'hide') {
      const { updated } = await api.setReviewsPublished(ids, op === 'publish')
      message = `${op === 'publish' ? 'Published' : 'Hid'} ${plural(updated.length, 'review')}`
    } else if (op === 'delete') {
      const { deleted } = await api.deleteReviews(ids)
      message = `Deleted ${plural(deleted.length, 'review')}`
    } else {
      return fail('Unknown change')
    }
  } catch (error) {
    return fail(errorMessage(error, 'Could not change those reviews'))
  }

  revalidatePath('/reviews')
  revalidatePath('/places')
  revalidatePath('/', 'layout')
  await flash('success', message)
  return { done: Date.now() }
}
