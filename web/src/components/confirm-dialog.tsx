'use client'

import { useEffect, useId, useRef } from 'react'

/**
 * "Are you sure?" in the site's own look, in place of the browser's
 * window.confirm - which ignores the theme, the language's font, and on some
 * phones shows the site's address as its title.
 *
 * A native <dialog> opened with showModal(): focus stays inside it, Escape
 * and a tap on the dimmed page both cancel, and focus returns to the button
 * that opened it. Cancel is focused first, so a stray Enter is the safe answer.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  onAnswer,
}: {
  open: boolean
  title: string
  message?: string
  confirmLabel: string
  cancelLabel: string
  onAnswer: (ok: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={message ? `${id}-message` : undefined}
      className="confirm-dialog"
      onCancel={(event) => {
        event.preventDefault()
        onAnswer(false)
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onAnswer(false)
      }}
    >
      {open && (
        <div className="p-6">
          <span
            aria-hidden
            className="mb-4 flex size-12 items-center justify-center rounded-full bg-[var(--color-danger-soft)] text-[var(--color-danger)]"
          >
            <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
            </svg>
          </span>
          <h2 id={`${id}-title`} className="text-lg font-extrabold tracking-tight">
            {title}
          </h2>
          {message && (
            <p id={`${id}-message`} className="mt-1.5 text-sm text-[var(--color-muted)]">
              {message}
            </p>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button type="button" autoFocus className="btn btn-secondary min-h-11 px-5" onClick={() => onAnswer(false)}>
              {cancelLabel}
            </button>
            <button
              type="button"
              className="btn min-h-11 bg-[var(--color-danger)] px-5 text-[var(--color-surface)] hover:brightness-110"
              onClick={() => onAnswer(true)}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  )
}
