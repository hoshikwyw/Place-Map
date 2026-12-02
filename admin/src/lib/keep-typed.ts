import { startTransition, type FormEvent } from 'react'

/**
 * The props for a <form> that keeps what was typed when the save is refused.
 *
 * React empties a form's fields back to their defaults once its action has
 * run, whatever the action answered - so "that slug is taken" also threw away
 * everything else that had just been typed. Submitting by hand skips that
 * reset. `action` stays: it is what works before the page's JavaScript has
 * loaded, and React still reports the submit as pending to useFormStatus.
 *
 * The button pressed goes along too: a bulk bar tells its changes apart by it.
 */
export function keepTyped(action: (form: FormData) => void) {
  return {
    action,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter)
      startTransition(() => action(form))
    },
  }
}
