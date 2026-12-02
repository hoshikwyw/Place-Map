'use client'

import { useEffect, useState } from 'react'
import { placeOpenAt, type Closure, type OpeningHours, type PlaceOpenState } from '@place-map/shared'
import { clockTime, t, type Locale } from '@/lib/i18n'

/**
 * Computed in the browser, after mount, on purpose.
 *
 * Pages are cached for minutes at a time; an "Open now" baked into the HTML at
 * 17:58 would still say open at 18:03. Evaluating on the client keeps it true
 * at the moment someone reads it - in the place's time zone, not the reader's.
 * Rendering nothing until mounted also avoids a server/client hydration
 * mismatch, since the two clocks never agree to the second.
 *
 * A soft chip rather than coloured text: green for open, rose for closed -
 * readable as a state at a glance, without shouting.
 */
export function OpenNow({
  hours,
  closure,
  timeZone,
  locale,
  variant = 'chip',
}: {
  hours: OpeningHours | null
  closure: Closure | null
  timeZone: string
  locale: Locale
  /**
   * `chip`: a soft filled pill, for a place's own page, where it is one of
   * the facts that decide a visit. `inline`: a dot and the words, for a card
   * in a grid, where a dozen filled pills would be the loudest thing on the
   * screen.
   */
  variant?: 'chip' | 'inline'
}) {
  const [state, setState] = useState<PlaceOpenState | null>(null)

  useEffect(() => {
    const update = () => setState(placeOpenAt({ opening_hours: hours, closure }, new Date(), timeZone))
    update()
    const timer = setInterval(update, 60_000)
    return () => clearInterval(timer)
  }, [hours, closure, timeZone])

  if (!state) return null
  const text = t(locale)

  if (variant === 'inline') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 text-sm font-semibold ${
          state.open ? 'text-[var(--color-open)]' : 'text-[var(--color-closed)]'
        }`}
      >
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
        {state.closure ? text.closedForNow : state.open ? text.openNow : text.closedNow}
      </span>
    )
  }

  // The page this is on says it in full, with the date: ClosedNotice.
  if (state.closure) return null

  return state.open ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-success-soft)] px-3 py-1.5 text-sm font-bold text-[var(--color-open)]">
      <span aria-hidden className="size-2 rounded-full bg-current" />
      {text.openNow}
      {state.closesAt && (
        <span className="font-semibold opacity-80">· {text.closesAt(clockTime(locale, state.closesAt))}</span>
      )}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-danger-soft)] px-3 py-1.5 text-sm font-bold text-[var(--color-closed)]">
      <span aria-hidden className="size-2 rounded-full bg-current" />
      {text.closedNow}
    </span>
  )
}
