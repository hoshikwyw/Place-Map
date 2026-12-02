'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { CreateBrandSchema, UpdateBrandSchema, UpdatePlaceSchema } from '@place-map/shared'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { env } from '@/lib/env'
import { checkbox, links, localized, text } from '@/lib/form'
import { ICON, checkFile, encode, uploadToImageKit } from '@/lib/imagekit'
import { findBranchGroups, remainder } from '@/lib/branch-groups'
import { validate } from '@/lib/validate'
import type { ActionState } from './auth'
import { errorMessage, fail, flash } from '@/lib/flash'

/**
 * Brands: what a business's branches share. Same shape as the category
 * actions - every action re-checks the session, because an action is a POST
 * endpoint of its own and the page guard does not cover it.
 */

function fields(form: FormData) {
  return {
    slug: text(form, 'slug') ?? '',
    name: localized(form, 'name') ?? {},
    description: localized(form, 'description'),
    website: text(form, 'website'),
    links: links(form),
    // Carried through a hidden field: saving the rest of the form must not
    // drop a logo that was uploaded separately.
    logo: text(form, 'logo'),
    is_active: checkbox(form, 'is_active'),
  }
}

/** Every page that shows a brand's name: its own, the list, and the places. */
function refresh(id?: number) {
  revalidatePath('/brands')
  if (id !== undefined) revalidatePath(`/brands/${id}`)
  revalidatePath('/places')
}

export async function createBrand(_state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const parsed = validate(CreateBrandSchema, fields(form))
  if (parsed.error) return fail(parsed.error)

  let created
  try {
    created = await api.createBrand(parsed.data)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not create brand')
  }

  refresh()
  await flash('success', 'Brand created')
  // To the editor, where the logo goes and the branches are listed.
  redirect(`/brands/${created.id}`)
}

export async function updateBrand(id: number, _state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const parsed = validate(UpdateBrandSchema, fields(form))
  if (parsed.error) return fail(parsed.error)

  try {
    await api.updateBrand(id, parsed.data)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not save brand')
  }

  refresh(id)
  await flash('success', 'Brand saved')
  // Back to the list, as every other editor does once its form is saved.
  redirect('/brands')
}

/** The logo, uploaded on its own like a category icon: the brand must exist first. */
export async function uploadBrandLogo(
  id: number,
  slug: string,
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireSession()

  const imagekit = env.imagekit
  if (!imagekit) {
    return fail('Logo upload is not configured - set IMAGEKIT_URL_ENDPOINT and IMAGEKIT_PRIVATE_KEY.')
  }

  const checked = checkFile(form.get('file'))
  if ('error' in checked) return fail(checked.error)

  try {
    const encoded = await encode(Buffer.from(await checked.file.arrayBuffer()), ICON)
    const storagePath = await uploadToImageKit(
      imagekit.privateKey,
      encoded.buffer,
      `${slug}-${Date.now()}.webp`,
      '/brands',
    )
    await api.updateBrand(id, { logo: storagePath })
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Upload failed')
  }

  refresh(id)
  await flash('success', 'Logo uploaded')
  return {}
}

/** Clears the logo. The file stays on ImageKit, as deleted photos do. */
export async function removeBrandLogo(id: number): Promise<void> {
  await requireSession()
  try {
    await api.updateBrand(id, { logo: null })
  } catch (error) {
    await flash('error', errorMessage(error, 'Could not remove the logo'))
    return
  }
  await flash('success', 'Logo removed')
  refresh(id)
}

/**
 * Refused by the API while branches still point here. The refusal comes back
 * as a message on the page: thrown, it became a bare error screen, since
 * production Next.js hides a server action's error text.
 */
export async function deleteBrand(id: number, _state: ActionState, _form: FormData): Promise<ActionState> {
  await requireSession()

  try {
    await api.deleteBrand(id)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not delete brand')
  }

  refresh()
  await flash('success', 'Brand deleted')
  redirect('/brands')
}

/**
 * A URL-safe slug from a name, or '' when nothing Latin is left (a Myanmar-only
 * name). Cut to length before the hyphens are trimmed, so a cut that lands on
 * a hyphen cannot leave one at the end - which the API refuses.
 */
function slugify(name: string | undefined): string {
  return (name ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
}

/** The words every slug starts with: "shwe-ba" from "shwe-ba" and "shwe-ba-sanchaung". */
function commonSlug(slugs: string[]): string {
  const parts = slugs.map((slug) => slug.split('-'))
  const shared: string[] = []
  for (let i = 0; parts.every((words) => words[i] !== undefined && words[i] === parts[0]![i]); i++) {
    shared.push(parts[0]![i]!)
  }
  return shared.join('-').slice(0, 60).replace(/-+$/, '')
}

const message = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

/**
 * Turns a suggested group (lib/branch-groups.ts) into a brand in one step: the
 * shared name becomes the brand, every place in the group points at it, and a
 * place named "Shwe Ba Sanchaung" becomes "Shwe Ba" with the branch name
 * "Sanchaung" - otherwise it would read "Shwe Ba Sanchaung · …" forever.
 *
 * All or nothing. Every change is worked out and validated before anything is
 * written; if a place still fails to save partway through, the places already
 * linked are put back as they were and the new brand is deleted. Otherwise a
 * half-linked group would drop out of the suggestions - its linked places no
 * longer count - and pressing the button again would make a second brand.
 *
 * The brand takes the first description, website and links it finds among the
 * places; each place keeps its own as well, and those still win on its page.
 */
export async function makeBrandFromGroup(placeIds: number[], _state: ActionState, _form: FormData): Promise<ActionState> {
  await requireSession()

  let places
  try {
    places = await Promise.all(placeIds.map((id) => api.getPlace(id)))
  } catch (error) {
    return fail(`${message(error, 'A place could not be read')} - reload the page.`)
  }

  // Recomputed from the rows as they are now, not trusted from the page: a
  // place may have been renamed or given a brand since the list was drawn.
  const group = findBranchGroups(places).find((candidate) => candidate.places.length === places.length)
  if (!group) return fail('These places no longer look like one business - reload the page.')

  // What each place becomes, checked before anything is written.
  const changes = places.map((place) => {
    const name = { ...place.name }
    const branch: Record<string, string> = {}
    for (const [locale, brandName] of Object.entries(group.name)) {
      const rest = place.name[locale] ? remainder(place.name[locale]!, brandName) : null
      if (rest) {
        branch[locale] = rest
        name[locale] = brandName
      }
    }
    return { place, split: Object.keys(branch).length > 0 ? { name, branch } : {} }
  })
  for (const { place, split } of changes) {
    const checked = validate(UpdatePlaceSchema, { brand_id: 1, ...split })
    if (checked.error) return fail(`"${place.slug}" would not save: ${checked.error}`)
  }

  const shared = {
    description: places.find((place) => place.description)?.description ?? null,
    website: places.find((place) => place.website)?.website ?? null,
    links: places.find((place) => place.links?.length)?.links ?? [],
  }
  const base =
    slugify(group.name.en) ||
    slugify(Object.values(group.name)[0]) ||
    commonSlug(places.map((place) => place.slug)) ||
    `brand-${Date.now()}`

  let brand
  try {
    brand = await api.createBrand({ slug: base, name: group.name, ...shared })
  } catch (error) {
    // A place or an earlier brand may already have the obvious slug.
    if (!(error instanceof api.ApiError) || !/slug/i.test(error.message)) {
      return fail(message(error, 'Could not create the brand'))
    }
    try {
      brand = await api.createBrand({ slug: `${base}-brand`, name: group.name, ...shared })
    } catch (retry) {
      return fail(message(retry, 'Could not create the brand'))
    }
  }

  const linked: typeof places = []
  for (const { place, split } of changes) {
    try {
      await api.updatePlace(place.id, { brand_id: brand.id, ...split }, { checked: false })
      linked.push(place)
    } catch (error) {
      // Put back what was done, then the brand itself.
      const undone = await Promise.allSettled([
        ...linked.map((done) =>
          api.updatePlace(done.id, { brand_id: done.brand_id ?? null, name: done.name, branch: done.branch ?? null }, { checked: false }),
        ),
      ])
      const clean = undone.every((result) => result.status === 'fulfilled')
      if (clean) await api.deleteBrand(brand.id).catch(() => {})
      refresh()
      return fail(
        clean
          ? `Could not link "${place.slug}": ${message(error, 'save failed')}. Nothing was changed.`
          : `Could not link "${place.slug}": ${message(error, 'save failed')}. Undoing the others also failed - check the brand "${brand.slug}" and its places by hand.`,
      )
    }
  }

  refresh(brand.id)
  await flash('success', `Brand created from ${places.length} places`)
  redirect(`/brands/${brand.id}`)
}
