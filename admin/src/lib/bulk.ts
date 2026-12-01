/**
 * Small pieces every bulk action shares (places, reviews, suggestions). A
 * plain module: a 'use server' file may only export actions.
 */

/** The ticked rows the bulk bar sent, as `ids`: positive whole numbers, each once. */
export function idsOf(form: FormData): number[] {
  return [...new Set(form.getAll('ids').map(Number))].filter((id) => Number.isSafeInteger(id) && id > 0)
}

/** "1 place", "3 places". */
export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
