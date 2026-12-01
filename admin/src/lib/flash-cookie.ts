/**
 * The one-shot message an action leaves for the toaster, shared by the server
 * (lib/flash.ts writes it) and the browser (components/toasts.tsx reads and
 * clears it). A plain module so both sides can import it.
 *
 * A cookie rather than a return value because most actions end in
 * `redirect()`, which never returns to the form that called it - the cookie
 * rides on the redirect's response and is waiting when the next page shows.
 */

export const FLASH_COOKIE = 'place-map-flash'

export type FlashType = 'success' | 'error' | 'info'

export interface Flash {
  type: FlashType
  title: string
  description?: string
}

export function parseFlash(raw: string): Flash | null {
  try {
    const value = JSON.parse(raw) as Partial<Flash>
    if (value.type !== 'success' && value.type !== 'error' && value.type !== 'info') return null
    if (typeof value.title !== 'string' || !value.title) return null
    return {
      type: value.type,
      title: value.title,
      description: typeof value.description === 'string' ? value.description : undefined,
    }
  } catch {
    return null
  }
}
