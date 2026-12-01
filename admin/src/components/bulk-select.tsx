'use client'

import { createContext, useActionState, useContext, useEffect, useState, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import { bulkUpdatePlaces } from '@/actions/places'
import { Select, type SelectOption } from './select'
import { Button } from './ui'

/**
 * Ticking places on the list and changing them together: hide or show them,
 * move them to another category, link them to a brand.
 *
 * The page stays a server component. Each card's <li> becomes a BulkItem with
 * a tick box over its photo, and the bar appears at the bottom of the screen
 * once anything is ticked. What is ticked lives here, in the browser, and
 * goes to the server only when a button in the bar is pressed.
 */

interface Selection {
  selected: Set<number>
  toggle: (id: number) => void
}

const SelectionContext = createContext<Selection | null>(null)

export function BulkSelect({
  ids,
  categories,
  brands,
  children,
}: {
  /** Every place on this page, for "Select all". */
  ids: number[]
  categories: SelectOption[]
  brands: SelectOption[]
  children: ReactNode
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [state, action] = useActionState(bulkUpdatePlaces, {})

  const toggle = (id: number) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // Done: the change is made and toasted, so the ticks have served their purpose.
  useEffect(() => {
    if (state.done) setSelected(new Set())
  }, [state.done])

  // A different page of the list (paging, a search) is a different set of places.
  const idsKey = ids.join(',')
  useEffect(() => {
    const onPage = new Set(idsKey.split(',').map(Number))
    setSelected((current) => new Set([...current].filter((id) => onPage.has(id))))
  }, [idsKey])

  // Escape lets go of the selection, as it closes anything else on screen.
  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size])

  const allTicked = ids.length > 0 && ids.every((id) => selected.has(id))

  return (
    <SelectionContext.Provider value={{ selected, toggle }}>
      <div data-selecting={selected.size > 0 || undefined} className="group/bulk">
        {children}
      </div>

      {selected.size > 0 && (
        <>
          {/* Room under the last row, so the bar never covers a card for good. */}
          <div aria-hidden className="h-28" />

          <form
            action={action}
            aria-label="Change the ticked places"
            className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-5xl rounded-[var(--brand-radius-lg,20px)] border border-[var(--color-line)] bg-[var(--color-surface)] p-3 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.35)]"
          >
            {[...selected].map((id) => (
              <input key={id} type="hidden" name="ids" value={id} />
            ))}

            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-1 text-sm font-bold" aria-live="polite">
                {selected.size} selected
              </p>
              <button
                type="button"
                onClick={() => setSelected(allTicked ? new Set() : new Set(ids))}
                className="btn btn-ghost h-9 px-3 text-sm"
              >
                {allTicked ? 'Select none' : `Select all ${ids.length}`}
              </button>

              <span className="mx-1 hidden h-6 w-px bg-[var(--color-line)] sm:block" />

              <BarButton op="hide">Hide</BarButton>
              <BarButton op="show">Show</BarButton>

              <span className="mx-1 hidden h-6 w-px bg-[var(--color-line)] sm:block" />

              <div className="flex items-center gap-2">
                <Select name="category_id" aria-label="Category to move them to" placeholder="Category…" options={categories} className="w-40" />
                <BarButton op="category">Move</BarButton>
              </div>

              <div className="flex items-center gap-2">
                <Select
                  name="brand_id"
                  aria-label="Brand to link them to"
                  placeholder="Brand…"
                  options={[{ value: 'none', label: 'No brand' }, ...brands]}
                  className="w-40"
                />
                <BarButton op="brand">Set</BarButton>
              </div>

              <button
                type="button"
                onClick={() => setSelected(new Set())}
                aria-label="Clear the selection"
                title="Clear (Esc)"
                className="btn btn-ghost btn-icon ml-auto size-9"
              >
                ✕
              </button>
            </div>

            {state.error && <p className="mt-2 text-sm font-semibold text-[var(--color-danger)]">{state.error}</p>}
          </form>
        </>
      )}
    </SelectionContext.Provider>
  )
}

/** A change button: which change it is travels as `op`, and it spins while that runs. */
function BarButton({ op, children }: { op: string; children: string }) {
  const { pending, data } = useFormStatus()
  const mine = pending && data?.get('op') === op
  return (
    <Button
      type="submit"
      name="op"
      value={op}
      variant="ghost"
      loading={mine}
      disabled={pending}
      className="h-10 px-3.5 text-sm"
    >
      {children}
    </Button>
  )
}

/**
 * One card on the list, with its tick box. The box sits over the card's photo
 * corner, beside the link rather than inside it, so ticking never opens the
 * place. Shown on hover or focus while nothing is ticked, and on every card
 * once something is - and always on a touch screen, which has no hover.
 */
export function BulkItem({ id, label, children }: { id: number; label: string; children: ReactNode }) {
  const selection = useContext(SelectionContext)
  const ticked = selection?.selected.has(id) ?? false

  return (
    <li className={`group/item relative rounded-lg ${ticked ? 'ring-2 ring-[var(--color-accent)]' : ''}`}>
      {children}
      {selection && (
        <label
          className={`absolute left-2 top-2 flex size-7 cursor-pointer items-center justify-center rounded-md bg-[var(--color-surface)] shadow-sm ring-1 ring-[var(--color-line)] transition ${
            ticked
              ? 'opacity-100'
              : 'opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/item:opacity-100 [@media(hover:hover)]:group-focus-within/item:opacity-100 [@media(hover:hover)]:group-data-[selecting]/bulk:opacity-100'
          }`}
        >
          <input
            type="checkbox"
            checked={ticked}
            onChange={() => selection.toggle(id)}
            aria-label={`Select ${label}`}
            className="size-4 cursor-pointer accent-[var(--color-accent)]"
          />
        </label>
      )}
    </li>
  )
}
