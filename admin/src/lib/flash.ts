import 'server-only'
import { cookies } from 'next/headers'
import { FLASH_COOKIE, type Flash, type FlashType } from './flash-cookie'

/**
 * Leaves a toast for the page the action returns to (components/toasts.tsx).
 * Call it before `redirect()`, which throws. One per action: a later call
 * replaces an earlier one.
 *
 * Not httpOnly - the browser has to read and clear it. It only ever holds a
 * message the dashboard wrote itself, and lives a minute at most in case the
 * page never shows it.
 */
export async function flash(type: FlashType, title: string, description?: string): Promise<void> {
  const value: Flash = { type, title, ...(description ? { description } : {}) }
  ;(await cookies()).set(FLASH_COOKIE, JSON.stringify(value), {
    path: '/',
    maxAge: 60,
    sameSite: 'lax',
  })
}

/** An action's failure: the message stays on the form, and is toasted too. */
export async function fail(error: string): Promise<{ error: string }> {
  await flash('error', error)
  return { error }
}

/** The message of whatever a failed API call threw. */
export const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback
