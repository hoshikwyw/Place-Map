'use server'

import { revalidatePath } from 'next/cache'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { errorMessage, flash } from '@/lib/flash'

/**
 * Takes a search off the "found nothing" list. Done: the place is added, or
 * the spelling is fixed - searched and missed again, it comes back. Ignore:
 * nonsense or spam, never shown again.
 */
export async function dismissMiss(term: string, ignore: boolean): Promise<void> {
  await requireSession()
  try {
    await api.dismissSearchMisses([term], ignore)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not take that off the list'))
    return
  }
  await flash('success', ignore ? 'Ignored' : 'Marked done', `“${term.slice(0, 100)}”`)
  revalidatePath('/searches')
  revalidatePath('/')
}
