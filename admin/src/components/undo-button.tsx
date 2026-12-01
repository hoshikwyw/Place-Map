'use client'

import { useFormStatus } from 'react-dom'
import { Button } from './ui'

/**
 * The Undo beside an activity entry. Asks first only when undoing takes
 * something away - an added place goes again, with whatever it has gained -
 * since every other undo can itself be undone from the same list.
 */
export function UndoButton({
  action,
  confirm,
  label,
  redo = false,
}: {
  action: () => Promise<void>
  confirm?: string
  label: string
  /** The entry is itself an undo, so this puts the change back. */
  redo?: boolean
}) {
  return (
    <form action={action}>
      <Submit confirm={confirm} label={label} redo={redo} />
    </form>
  )
}

function Submit({ confirm, label, redo }: { confirm?: string; label: string; redo: boolean }) {
  const { pending } = useFormStatus()
  return (
    <Button
      type="submit"
      variant="ghost"
      loading={pending}
      aria-label={label}
      className="h-8 min-h-0 px-3 text-xs"
      onClick={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault()
      }}
    >
      {pending ? (redo ? 'Redoing…' : 'Undoing…') : redo ? 'Redo' : 'Undo'}
    </Button>
  )
}
