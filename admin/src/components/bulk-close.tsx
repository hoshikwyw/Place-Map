'use client'

import { useRef, useState, type KeyboardEvent } from 'react'
import { BarButton } from './bulk-select'
import { ClosureFields } from './closure-field'

/**
 * "Close for now" in the places bar: the button opens the date and the note,
 * which then go to every ticked place. Reopening needs neither, so it is one
 * press.
 */
export function BulkClose({ locales }: { locales: string[] }) {
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)

  // Enter in a text box presses the form's first submit button, and in this
  // bar that is "Hide". Here it means the button beside the boxes.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
    event.preventDefault()
    if (event.nativeEvent.isComposing) return
    panel.current?.querySelector<HTMLButtonElement>('button[name=op]')?.click()
  }

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="btn btn-secondary h-10 px-3.5 text-sm"
      >
        Close for now…
      </button>
      <BarButton op="reopen">Reopen</BarButton>

      {open && (
        // Last and full width: a row of its own under the buttons.
        <div
          ref={panel}
          role="group"
          aria-label="Close for now"
          onKeyDown={onKeyDown}
          className="order-last mt-1 w-full space-y-4 border-t border-[var(--color-line)] pt-3"
        >
          <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
            <ClosureFields locales={locales} />
          </div>
          <div className="flex justify-end">
            <BarButton op="close">Close them</BarButton>
          </div>
        </div>
      )}
    </>
  )
}
