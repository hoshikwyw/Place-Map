'use server'

import { redirect } from 'next/navigation'
import { endSession, passwordMatches, startSession } from '@/lib/auth'
import { fail, flash } from '@/lib/flash'

export interface ActionState {
  error?: string
  /** When the action last succeeded, for a form that stays on screen and has to reset itself (the bulk bar). */
  done?: number
}

export async function signIn(_state: ActionState, form: FormData): Promise<ActionState> {
  const password = form.get('password')

  if (typeof password !== 'string' || !passwordMatches(password)) {
    // Deliberately vague and deliberately slow-ish: the comparison itself is
    // constant time, and there is nothing here to enumerate.
    return fail('Wrong password')
  }

  await startSession()
  await flash('success', 'Signed in')
  // The overview: what is waiting, and what is still missing.
  redirect('/')
}

export async function signOut(): Promise<void> {
  await endSession()
  await flash('info', 'Signed out')
  redirect('/login')
}
