'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { CreatePlaceSchema, UpdatePlaceSchema, WriteClosureSchema, dateIn, type SimilarPlace } from '@place-map/shared'
import { TIME_ZONE, dateText } from '@/lib/activity'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import {
  HoursParseError,
  amenities,
  checkbox,
  hours,
  links,
  localized,
  number,
  text,
} from '@/lib/form'
import { validate } from '@/lib/validate'
import type { ActionState } from './auth'
import { errorMessage, fail, flash } from '@/lib/flash'
import { idsOf, plural } from '@/lib/bulk'

function fields(form: FormData) {
  return {
    category_id: number(form, 'category_id') ?? 0,
    slug: text(form, 'slug') ?? '',
    name: localized(form, 'name') ?? {},
    // Null, not absent, when cleared: an update must be able to turn a branch
    // back into an independent place.
    brand_id: number(form, 'brand_id'),
    // A branch name only means something beside a brand. Clearing the brand
    // clears it too - otherwise the now-independent place would still read
    // "Shwe Ba · Junction City" everywhere.
    branch: number(form, 'brand_id') ? localized(form, 'branch') : null,
    description: localized(form, 'description'),
    address: text(form, 'address'),
    lat: number(form, 'lat'),
    lng: number(form, 'lng'),
    phone: text(form, 'phone'),
    website: text(form, 'website'),
    opening_hours: hours(form),
    closure: closure(form),
    links: links(form),
    price_level: number(form, 'price_level'),
    price_min: number(form, 'price_min'),
    price_max: number(form, 'price_max'),
    amenities: amenities(form),
    rating: number(form, 'rating'),
    rating_count: number(form, 'rating_count') ?? 0,
    sort_order: number(form, 'sort_order') ?? 0,
    is_active: checkbox(form, 'is_active'),
  }
}

/** Closed for now, when ticked; null otherwise, which also clears one that is over. */
const closure = (form: FormData) => (checkbox(form, 'closed') ? closureFields(form) : null)

/** The date and note, from a place's form or the bulk bar. */
function closureFields(form: FormData) {
  const reopens = text(form, 'closure_reopens')
  // Today counts as open, so this would close nothing - most likely a typo in
  // the year, and silently saving it as "open" would be the worst reading.
  if (reopens !== null && reopens <= dateIn(TIME_ZONE, new Date())) {
    throw new ClosureError('“Reopens on” must be after today.')
  }
  return { reopens_on: reopens, note: localized(form, 'closure_note') }
}

class ClosureError extends Error {}

/** The hours boxes are free text, so a typo there is a message, not a crash. */
function readFields(form: FormData) {
  try {
    return { values: fields(form) }
  } catch (error) {
    if (error instanceof HoursParseError || error instanceof ClosureError) return { error: error.message }
    throw error
  }
}

export async function createPlace(_state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const read = readFields(form)
  if (read.error) return fail(read.error)

  const parsed = validate(CreatePlaceSchema, read.values)
  if (parsed.error) return fail(parsed.error)

  let created
  try {
    created = await api.createPlace(parsed.data)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not create place')
  }

  revalidatePath('/places')
  // Straight to the editor: a new place has no photos yet, and that is the next
  // thing anyone entering data wants to do.
  await flash('success', 'Place created', 'Add its photos below.')
  redirect(`/places/${created.id}`)
}

export async function updatePlace(
  id: number,
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireSession()

  const read = readFields(form)
  if (read.error) return fail(read.error)

  const parsed = validate(UpdatePlaceSchema, read.values)
  if (parsed.error) return fail(parsed.error)

  try {
    await api.updatePlace(id, parsed.data)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not save place')
  }

  revalidatePath('/places')
  revalidatePath(`/places/${id}`)
  await flash('success', 'Place saved')
  // Back to the list, as categories and amenities do: the edit is done.
  // Photos are not part of this form - they upload on their own, on this
  // page, without pressing Save.
  redirect('/places')
}

export async function deletePlace(id: number): Promise<void> {
  await requireSession()
  try {
    await api.deletePlace(id)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not delete place'))
    return
  }
  await flash('success', 'Place deleted')

  revalidatePath('/places')
  redirect('/places')
}

const places = (count: number) => plural(count, 'place')

/**
 * The bulk bar on the places list: one change to every place ticked. Which
 * change is the button pressed (`op`); the category or brand comes from the
 * bar's own picker. One request, so the batch lands or fails as a whole.
 */
export async function bulkUpdatePlaces(_state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const ids = idsOf(form)
  if (ids.length === 0) return fail('Tick at least one place first')

  const op = form.get('op')
  let changes: Parameters<typeof api.bulkUpdatePlaces>[1]
  let done: (count: number) => string

  if (op === 'checked') {
    changes = { checked: true }
    done = (count) => `Marked ${places(count)} checked`
  } else if (op === 'reopen') {
    changes = { closure: null }
    done = (count) => `Reopened ${places(count)}`
  } else if (op === 'close') {
    let until
    try {
      until = closureFields(form)
    } catch (error) {
      if (error instanceof ClosureError) return fail(error.message)
      throw error
    }
    const parsed = validate(WriteClosureSchema, until)
    if (parsed.error) return fail(parsed.error)
    changes = { closure: parsed.data }
    const day = until.reopens_on
    done = (count) => `Closed ${places(count)} ${day ? `until ${dateText(day)}` : 'for now'}`
  } else if (op === 'hide' || op === 'show') {
    changes = { is_active: op === 'show' }
    done = (count) => `${op === 'show' ? 'Showed' : 'Hid'} ${places(count)}`
  } else if (op === 'category') {
    const categoryId = number(form, 'category_id')
    if (!categoryId) return fail('Pick the category to move them to')
    const category = (await api.listCategories().catch(() => [])).find((row) => row.id === categoryId)
    changes = { category_id: categoryId }
    done = (count) => `Moved ${places(count)} to ${category ? nameOf(category.name, category.slug) : 'the category'}`
  } else if (op === 'brand') {
    const raw = text(form, 'brand_id')
    if (!raw) return fail('Pick a brand, or "No brand"')
    if (raw === 'none') {
      changes = { brand_id: null }
      done = (count) => `Took ${places(count)} out of their brand`
    } else {
      const brandId = Number(raw)
      const brand = (await api.listBrands().catch(() => [])).find((row) => row.id === brandId)
      changes = { brand_id: brandId }
      done = (count) => `Linked ${places(count)} to ${brand ? nameOf(brand.name, brand.slug) : 'the brand'}`
    }
  } else {
    return fail('Unknown change')
  }

  let result
  try {
    result = await api.bulkUpdatePlaces(ids, changes)
  } catch (error) {
    return fail(errorMessage(error, 'Could not change those places'))
  }

  revalidatePath('/places')
  revalidatePath('/brands')
  await flash(
    'success',
    done(result.updated.length),
    // Branch names are a place's own: linking says what is left to do.
    op === 'brand' && changes.brand_id
      ? 'Give each its branch name on its own page.'
      : result.missing.length > 0
        ? `${places(result.missing.length)} had already been deleted.`
        : undefined,
  )
  return { done: Date.now() }
}

/** "Select all 240 matching": the ids behind the list's filters, every page of it. */
export async function matchingPlaceIds(filter: api.PlaceFilter): Promise<{ ids: number[] } | { error: string }> {
  await requireSession()
  try {
    return { ids: await api.listPlaceIds(filter) }
  } catch (error) {
    return { error: errorMessage(error, 'Could not select them all') }
  }
}

/** A catalog row's name for a message: the first language that has one. */
function nameOf(name: Record<string, string>, fallback: string) {
  return name.en ?? Object.values(name)[0] ?? fallback
}

/**
 * The place form's "Already here?": asked as the name, branch or pin changes.
 * Only a hint - when the check cannot be made (an older API, a blip) the form
 * says nothing rather than show an error about something it did not ask for.
 */
export async function checkDuplicates(probe: api.SimilarProbe): Promise<SimilarPlace[]> {
  await requireSession()
  const clean = (list: unknown) =>
    (Array.isArray(list) ? list : []).filter((item): item is string => typeof item === 'string').map((item) => item.slice(0, 200)).slice(0, 10)
  const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  try {
    return await api.findSimilarPlaces({
      names: clean(probe?.names),
      branches: clean(probe?.branches),
      brandId: finite(probe?.brandId),
      lat: finite(probe?.lat),
      lng: finite(probe?.lng),
      exclude: finite(probe?.exclude),
    })
  } catch {
    return []
  }
}

/** "Still correct" on a place's page: checked today, nothing else changed. */
export async function markChecked(id: number): Promise<void> {
  await requireSession()
  try {
    await api.markPlaceChecked(id)
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not mark it checked'))
    return
  }
  await flash('success', 'Marked checked', 'It drops off the list of places to check for six months.')
  revalidatePath(`/places/${id}`)
  revalidatePath('/places')
  revalidatePath('/')
}
