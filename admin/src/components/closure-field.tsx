'use client'

import { useState } from 'react'
import { activeClosure, type WriteClosure } from '@place-map/shared'
import { TIME_ZONE } from '@/lib/activity'
import { LocalizedField } from './form-parts'
import { Field, Input } from './ui'

/** When it reopens and why. Also in the places list's bulk bar, for many at once. */
export function ClosureFields({ locales, closure }: { locales: string[]; closure?: WriteClosure | null }) {
  return (
    <>
      <Field label="Reopens on" hint="The first day open again: from then it shows as open by itself. Blank if not known yet.">
        <Input name="closure_reopens" type="date" defaultValue={closure?.reopens_on ?? ''} className="max-w-56" />
      </Field>
      <LocalizedField name="closure_note" label="Note for visitors" locales={locales} values={closure?.note} />
    </>
  )
}

/**
 * "Closed for now": a tick, then when it reopens and why - both optional.
 *
 * One whose reopening day has come shows as not closed, because it no longer
 * is; saving the form then clears what was left of it.
 */
export function ClosureField({ locales, closure }: { locales: string[]; closure?: WriteClosure | null }) {
  const active = activeClosure(closure, new Date(), TIME_ZONE)
  const [closed, setClosed] = useState(active !== null)

  return (
    <div className="space-y-5">
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          name="closed"
          defaultChecked={active !== null}
          onChange={(event) => setClosed(event.target.checked)}
          className="size-4 accent-[var(--color-accent)]"
        />
        Closed for now
      </label>

      {/* Hidden, not removed: unticking by mistake and ticking again keeps
          what was typed. The server ignores these without the tick. */}
      <div className={closed ? 'space-y-5' : 'hidden'}>
        <ClosureFields locales={locales} closure={active} />
      </div>
    </div>
  )
}
