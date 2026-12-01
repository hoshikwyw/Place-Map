'use client'

import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'

/**
 * The dashboard's "are you sure?" - one modal, drawn in the dashboard's own
 * colours, in place of the browser's grey window.confirm box.
 *
 * Mounted once (<ConfirmHost /> in the root layout); anything may open it with
 * `ask(...)`, which resolves true or false. A native <dialog> opened with
 * showModal(): the browser keeps focus inside it, Escape cancels, and focus
 * goes back to the button that opened it when it closes.
 */

export interface ConfirmOptions {
  /** The question, short: "Delete Tea House?" */
  title: string
  /** What happens, or the gentler alternative. */
  message?: string
  /** The yes button: say what it does - "Delete", not "OK". */
  confirmLabel?: string
  cancelLabel?: string
  /** danger: red, and Cancel is the button focused, so Enter is the safe answer. */
  tone?: 'danger' | 'default'
}

/** A bare string is the title; everything else takes its default. */
export type Confirm = string | ConfirmOptions

const asOptions = (confirm: Confirm): ConfirmOptions => (typeof confirm === 'string' ? { title: confirm } : confirm)

interface Request extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

let show: ((request: Request) => void) | null = null

/** Opens the modal. Resolves false if nothing is mounted to show it - never a silent yes. */
export function ask(confirm: Confirm): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) return resolve(false)
    show({ ...asOptions(confirm), resolve })
  })
}

/**
 * An onClick for a submit button: stops the submit, asks, and submits the
 * same form with the same button if the answer is yes - so the button's
 * name/value (a bulk bar's `op`) and the form's pending state are exactly what
 * a plain click gives.
 */
export function confirmFirst(confirm: Confirm | undefined) {
  return (event: MouseEvent<HTMLButtonElement>) => {
    if (!confirm) return
    const button = event.currentTarget
    event.preventDefault()
    void ask(confirm).then((ok) => {
      if (ok) button.form?.requestSubmit(button)
    })
  }
}

export function ConfirmHost() {
  const [request, setRequest] = useState<Request | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    show = (next) => setRequest((current) => {
      // A second question while one is open: the first is answered "no".
      current?.resolve(false)
      return next
    })
    return () => {
      show = null
    }
  }, [])

  useEffect(() => {
    const element = dialog.current
    if (request && element && !element.open) element.showModal()
  }, [request])

  const answer = (ok: boolean) => {
    request?.resolve(ok)
    setRequest(null)
    dialog.current?.close()
  }

  const danger = request?.tone !== 'default'
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={request?.message ? `${id}-message` : undefined}
      className="confirm-dialog"
      // Escape: the browser closes it; this records the answer.
      onCancel={(event) => {
        event.preventDefault()
        answer(false)
      }}
      // A click on the dimmed backdrop lands on the dialog element itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) answer(false)
      }}
    >
      {request && (
        <div className="flex gap-4 p-6">
          <span
            aria-hidden
            className={`flex size-11 shrink-0 items-center justify-center rounded-full ${
              danger
                ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                : 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
            }`}
          >
            {danger ? <WarningIcon /> : <QuestionIcon />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="break-words text-lg font-extrabold tracking-tight">
              {request.title}
            </h2>
            {request.message && (
              <p id={`${id}-message`} className="mt-1.5 break-words text-sm text-[var(--color-muted)]">
                {request.message}
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                autoFocus={danger}
                onClick={() => answer(false)}
              >
                {request.cancelLabel ?? 'Cancel'}
              </button>
              <button
                type="button"
                className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
                autoFocus={!danger}
                onClick={() => answer(true)}
              >
                {request.confirmLabel ?? (danger ? 'Delete' : 'Continue')}
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  )
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  )
}

function QuestionIcon() {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.3M12 17h.01" />
    </svg>
  )
}
