'use client'

import { useEffect, useState } from 'react'
import { activeClosure, closureDay, type Closure } from '@place-map/shared'
import { t, type Locale } from '@/lib/i18n'

/**
 * "Temporarily closed  Reopens 18 Apr", with the editor's note - on the place's own
 * page, above everything, because it decides the visit.
 *
 * In the HTML from the start, unlike OpenNow: it holds for days rather than
 * minutes, and a search engine or a reader without JavaScript needs it most.
 * Then checked again in the browser, so a page cached the night before does
 * not still say closed on the morning it reopens.
 */
export function ClosedNotice({
  closure,
  initiallyClosed,
  timeZone,
  locale,
}: {
  closure: Closure
  /** What the server worked out, so both first renders agree. */
  initiallyClosed: boolean
  timeZone: string
  locale: Locale
}) {
  const [closed, setClosed] = useState(initiallyClosed)

  useEffect(() => {
    const update = () => setClosed(activeClosure(closure, new Date(), timeZone) !== null)
    update()
    const timer = setInterval(update, 60_000)
    return () => clearInterval(timer)
  }, [closure, timeZone])

  if (!closed) return null
  const text = t(locale)

  return (
    <div className="mt-5 rounded-[var(--brand-radius-md)] bg-[var(--color-danger-soft)] px-4 py-3">
      <p className="flex flex-wrap items-baseline gap-x-3 font-bold text-[var(--color-closed)]">
        {text.closedForNow}
        {closure.reopens_on && (
          <span className="font-semibold" suppressHydrationWarning>
            {text.reopens(closureDay(closure.reopens_on, locale, new Date()))}
          </span>
        )}
      </p>
      {closure.note && <p className="mt-1 break-words text-sm leading-relaxed">{closure.note}</p>}
    </div>
  )
}
