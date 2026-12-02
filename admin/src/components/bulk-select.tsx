'use client'

import { toast } from '@yusufceng1z/ding-react'
import { createContext, useActionState, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import type { ActionState } from '@/actions/auth'
import { keepTyped } from '@/lib/keep-typed'
import { confirmFirst, type Confirm } from './confirm'
import { Button } from './ui'

/**
 * Ticking rows on a list and changing them together - places, reviews,
 * suggestions.
 *
 * The page stays a server component. It wraps its list in BulkSelect, gives
 * each row a tick box (BulkItem over a card's photo, or BulkTick inline), and
 * hands over the action and the bar's buttons. What is ticked lives here, in
 * the browser, and goes to the server only when a button in the bar is
 * pressed: as `ids`, with the button's `op`.
 */

interface Selection {
  selected: Set<number>
  toggle: (id: number) => void
  /** Some of the ticked rows are not on this page. */
  across: boolean
  noun: string
}

const SelectionContext = createContext<Selection | null>(null)

export function BulkSelect({
  ids,
  action,
  noun,
  controls,
  matching,
  children,
}: {
  /** Every row on this page, for "Select all". */
  ids: number[]
  action: (state: ActionState, form: FormData) => Promise<ActionState>
  /** What a row is, for the bar's own words: "place", "review". */
  noun: string
  /** The bar's buttons: BarButtons, and any pickers they read. */
  controls: ReactNode
  /**
   * Offered once the whole page is ticked and there is more than it: the rows
   * of every page. `count` is how many that will be, `total` how many there are.
   */
  matching?: { total: number; count: number; load: () => Promise<{ ids: number[] } | { error: string }> }
  children: ReactNode
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [state, formAction] = useActionState(action, {})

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

  // Another page of the list (paging, a tab, a search) is a different set of rows.
  const idsKey = ids.join(',')
  const shownKey = useRef(idsKey)
  useEffect(() => {
    const before = new Set(shownKey.current.split(',').map(Number))
    shownKey.current = idsKey
    const onPage = new Set(idsKey.split(',').map(Number))
    setSelected((current) =>
      // Ticked across every page: let go of altogether, rather than quietly
      // become the few of them that happen to be on this one.
      [...current].some((id) => !before.has(id)) ? new Set() : new Set([...current].filter((id) => onPage.has(id))),
    )
  }, [idsKey])

  const [loading, startLoading] = useTransition()
  const selectMatching = () =>
    startLoading(async () => {
      const asked = idsKey
      const result = await matching!.load().catch(() => ({ error: 'Could not select them all' }))
      if ('error' in result) toast.error(result.error)
      // Moved to another page of the list meanwhile: no longer what was asked.
      else if (shownKey.current === asked) setSelected(new Set(result.ids))
    })

  // Escape lets go of the selection, as it closes anything else on screen.
  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (event: KeyboardEvent) => {
      // Not while a confirm modal is open: that Escape answers the modal.
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size])

  const allTicked = ids.length > 0 && ids.every((id) => selected.has(id))
  const onPage = new Set(ids)
  const across = [...selected].some((id) => !onPage.has(id))

  return (
    <SelectionContext.Provider value={{ selected, toggle, across, noun }}>
      <div data-selecting={selected.size > 0 || undefined} className="group/bulk">
        {children}
      </div>

      {selected.size > 0 && (
        <>
          {/* Room under the last row, so the bar never covers one for good. */}
          <div aria-hidden className="h-28" />

          <form
            {...keepTyped(formAction)}
            aria-label={`Change the ticked ${noun}s`}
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
                onClick={() => setSelected(allTicked ? new Set() : new Set([...selected, ...ids]))}
                className="btn btn-ghost h-9 px-3 text-sm"
              >
                {allTicked ? 'Select none' : `Select all ${ids.length}`}
              </button>
              {matching && allTicked && !across && matching.total > ids.length && (
                <Button type="button" variant="ghost" loading={loading} onClick={selectMatching} className="h-9 px-3 text-sm">
                  {matching.count < matching.total
                    ? `Select the first ${matching.count} of ${matching.total}`
                    : `Select all ${matching.total} on every page`}
                </Button>
              )}

              <BarDivider />
              {controls}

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

/** A thin upright line between groups of buttons in the bar. */
export function BarDivider() {
  return <span aria-hidden className="mx-1 hidden h-6 w-px bg-[var(--color-line)] sm:block" />
}

/**
 * A change button in the bar: which change it is travels as `op`, and it
 * spins while that runs. `confirm` asks first - for the ones that cannot be
 * taken back.
 */
export function BarButton({
  op,
  confirm,
  danger = false,
  undoable = true,
  children,
}: {
  op: string
  confirm?: Confirm
  danger?: boolean
  /** Whether Activity can take it back - said when asking about rows not in sight. */
  undoable?: boolean
  children: string
}) {
  const { pending, data } = useFormStatus()
  const selection = useContext(SelectionContext)
  // A slip on two cards in front of you is one thing; on every page, ask.
  const many: Confirm | undefined = selection?.across
    ? {
        title: `${children}: ${selection.selected.size} ${selection.noun}s?`,
        message: `That includes the ones on other pages.${undoable ? ' You can undo it from Activity.' : ''}`,
      }
    : undefined
  const question = confirm ?? many
  const mine = pending && data?.get('op') === op
  return (
    <Button
      type="submit"
      name="op"
      value={op}
      variant={danger ? 'danger' : 'ghost'}
      loading={mine}
      disabled={pending}
      className="h-10 px-3.5 text-sm"
      // The modal's yes button says what this one says: "Delete", "Hide".
      onClick={confirmFirst(
        question && { tone: danger ? 'danger' : 'default', confirmLabel: children, ...(typeof question === 'string' ? { title: question } : question) },
      )}
    >
      {children}
    </Button>
  )
}

/** Whether this row is ticked, for a row that draws its own highlight. */
function useTicked(id: number) {
  const selection = useContext(SelectionContext)
  return { selection, ticked: selection?.selected.has(id) ?? false }
}

/** The box itself. `className` places it. */
export function BulkTick({ id, label, className = '' }: { id: number; label: string; className?: string }) {
  const { selection, ticked } = useTicked(id)
  if (!selection) return null
  return (
    <label
      className={`flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-[var(--color-surface)] shadow-sm ring-1 ring-[var(--color-line)] ${className}`}
    >
      <input
        type="checkbox"
        checked={ticked}
        onChange={() => selection.toggle(id)}
        aria-label={`Select ${label}`}
        className="size-4 cursor-pointer accent-[var(--color-accent)]"
      />
    </label>
  )
}

/**
 * A card on a grid (components/record-card.tsx), with its box over the
 * photo's corner - beside the link rather than inside it, so ticking never
 * opens the record. Shown on hover or focus while nothing is ticked, and on
 * every card once something is - and always on a touch screen, which has no
 * hover to reveal it.
 */
export function BulkItem({ id, label, children }: { id: number; label: string; children: ReactNode }) {
  const { ticked } = useTicked(id)
  return (
    <li className={`group/item relative rounded-lg ${ticked ? 'ring-2 ring-[var(--color-accent)]' : ''}`}>
      {children}
      <BulkTick
        id={id}
        label={label}
        className={`absolute left-2 top-2 transition ${
          ticked
            ? ''
            : '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/item:opacity-100 [@media(hover:hover)]:group-focus-within/item:opacity-100 [@media(hover:hover)]:group-data-[selecting]/bulk:opacity-100'
        }`}
      />
    </li>
  )
}

/** A row of a stacked list (the inboxes): ringed when ticked; its BulkTick goes inside. */
export function BulkRow({ id, children }: { id: number; children: ReactNode }) {
  const { ticked } = useTicked(id)
  return <li className={`rounded-[var(--brand-radius-lg,20px)] ${ticked ? 'ring-2 ring-[var(--color-accent)]' : ''}`}>{children}</li>
}
