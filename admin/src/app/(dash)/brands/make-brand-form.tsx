'use client'

import { useActionState } from 'react'
import { makeBrandFromGroup } from '@/actions/brands'
import { ConfirmButton } from '@/components/form-parts'
import { ErrorBanner } from '@/components/ui'

/**
 * The "Make a brand" button for one suggested group. A client component only so
 * a refusal - a place that will not save, a slug that is taken - shows here as
 * a message, rather than as the error screen a thrown action would become.
 */
export function MakeBrandForm({ placeIds, name, count }: { placeIds: number[]; name: string; count: number }) {
  const [state, action] = useActionState(makeBrandFromGroup.bind(null, placeIds), {})

  return (
    <form action={action} className="flex flex-col items-end gap-2">
      <ConfirmButton confirm={{ title: `Make '${name}' a brand?`, message: `These ${count} places become its branches.` }}>Make a brand</ConfirmButton>
      <ErrorBanner message={state.error} />
    </form>
  )
}
