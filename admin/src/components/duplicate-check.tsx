'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { SimilarPlace, SimilarReason } from '@place-map/shared'
import { checkDuplicates } from '@/actions/places'
import type { SimilarProbe } from '@/lib/api'

/** Quiet time after the last keystroke before asking. */
const WAIT_MS = 600
/** Named in the bar; the rest are counted. */
const SHOWN = 2

/**
 * "Already here?" - other places that may be this one, shown in the form's
 * save bar while the name, branch, brand or pin are entered.
 *
 * Lives inside the form and reads it as it stands, so the form's fields stay
 * uncontrolled and know nothing of it. It listens for typing anywhere in the
 * form, for the pickers' clicks, and for `coordinates` - which the map-link
 * field sends when it fills the pin itself, with no keystroke to hear.
 *
 * Only ever a hint: saving is never blocked, because two places really can
 * share a name and a doorway.
 */
export function DuplicateCheck({ exclude, primary }: { exclude: number | null; primary: string }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [matches, setMatches] = useState<SimilarPlace[]>([])

  useEffect(() => {
    const form = anchor.current?.closest('form')
    if (!form) return

    let timer: ReturnType<typeof setTimeout> | undefined
    let lastKey = ''
    let latest = 0

    const read = (): SimilarProbe => {
      const data = new FormData(form)
      const strings = (prefix: string) =>
        [...data.entries()]
          .filter(([key, value]) => key.startsWith(`${prefix}.`) && typeof value === 'string' && value.trim())
          .map(([, value]) => String(value).trim())
      const number = (key: string) => {
        const value = data.get(key)
        if (typeof value !== 'string' || value.trim() === '') return null
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
      }
      return {
        names: strings('name'),
        branches: strings('branch'),
        brandId: number('brand_id'),
        lat: number('lat'),
        lng: number('lng'),
        exclude,
      }
    }

    const check = async () => {
      const probe = read()
      const key = JSON.stringify(probe)
      if (key === lastKey) return
      lastKey = key
      if (probe.names.length === 0 && (probe.lat === null || probe.lng === null)) {
        setMatches([])
        return
      }
      // Answers can arrive out of order; only the newest question's counts.
      const asked = ++latest
      const found = await checkDuplicates(probe).catch(() => [])
      if (asked === latest) setMatches(found)
    }

    const soon = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void check(), WAIT_MS)
    }

    const events = ['input', 'change', 'click', 'coordinates'] as const
    for (const name of events) form.addEventListener(name, soon)
    // A place opened for editing is checked too: a duplicate made before
    // this check existed is worth knowing about. After the same pause, not at
    // once - the pickers add their hidden fields only once they have mounted,
    // and a check before then would leave the brand out.
    soon()

    return () => {
      clearTimeout(timer)
      for (const name of events) form.removeEventListener(name, soon)
    }
  }, [exclude])

  const shown = matches.slice(0, SHOWN)
  const more = matches.slice(SHOWN)

  return (
    <span ref={anchor} role="status" aria-live="polite" className="block">
      {matches.length > 0 && (
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span className="font-bold text-[var(--color-accent)]">
            <span aria-hidden>⚠ </span>Already here?
          </span>
          {shown.map((match, index) => (
            <span key={match.id} className="min-w-0">
              <Link
                href={`/places/${match.id}`}
                target="_blank"
                className="font-semibold underline decoration-[var(--color-line)] underline-offset-2 hover:text-[var(--color-accent)] hover:decoration-current"
              >
                {title(match, primary)}
              </Link>{' '}
              <span className="text-[var(--color-muted)]">({why(match)})</span>
              {index < shown.length - 1 && <span className="text-[var(--color-muted)]">,</span>}
            </span>
          ))}
          {more.length > 0 && (
            <span className="text-[var(--color-muted)]" title={more.map((match) => title(match, primary)).join(', ')}>
              and {more.length} more
            </span>
          )}
        </span>
      )}
    </span>
  )
}

function title(match: SimilarPlace, primary: string): string {
  const pick = (field: Record<string, string> | null) => field?.[primary] ?? Object.values(field ?? {})[0]
  const name = pick(match.name) ?? match.slug
  const branch = pick(match.branch)
  return branch ? `${name} · ${branch}` : name
}

const REASONS: Record<SimilarReason, string> = {
  same_branch: 'same branch',
  same_name: 'same name',
  similar_name: 'similar name',
  nearby: '',
}

/** "same name, 12 m away, hidden" */
export function why(match: SimilarPlace): string {
  const parts = match.reasons.map((reason) => REASONS[reason]).filter(Boolean)
  // Same branch says the name already.
  if (parts[0] === 'same branch') parts.splice(1)
  if (match.distance_m !== null && (match.reasons.includes('nearby') || match.distance_m < 1000)) {
    parts.push(`${match.distance_m} m away`)
  } else if (match.distance_m !== null) {
    parts.push(`${(match.distance_m / 1000).toFixed(1)} km away`)
  }
  if (!match.is_active) parts.push('hidden')
  return parts.join(', ')
}
