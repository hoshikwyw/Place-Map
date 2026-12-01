'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { CreateBrandSchema, UpdateBrandSchema } from '@place-map/shared'
import * as api from '@/lib/api'
import { requireSession } from '@/lib/auth'
import { env } from '@/lib/env'
import { checkbox, links, localized, text } from '@/lib/form'
import { ICON, checkFile, encode, uploadToImageKit } from '@/lib/imagekit'
import { findBranchGroups, remainder } from '@/lib/branch-groups'
import { validate } from '@/lib/validate'
import type { ActionState } from './auth'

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
  if (parsed.error) return { error: parsed.error }

  let created
  try {
    created = await api.createBrand(parsed.data)
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not create brand' }
  }

  refresh()
  // To the editor, where the logo goes and the branches are listed.
  redirect(`/brands/${created.id}`)
}

export async function updateBrand(id: number, _state: ActionState, form: FormData): Promise<ActionState> {
  await requireSession()

  const parsed = validate(UpdateBrandSchema, fields(form))
  if (parsed.error) return { error: parsed.error }

  try {
    await api.updateBrand(id, parsed.data)
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not save brand' }
  }

  refresh(id)
  return {}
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
    return { error: 'Logo upload is not configured - set IMAGEKIT_URL_ENDPOINT and IMAGEKIT_PRIVATE_KEY.' }
  }

  const checked = checkFile(form.get('file'))
  if ('error' in checked) return { error: checked.error }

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
    return { error: error instanceof Error ? error.message : 'Upload failed' }
  }

  refresh(id)
  return {}
}

/** Clears the logo. The file stays on ImageKit, as deleted photos do. */
export async function removeBrandLogo(id: number): Promise<void> {
  await requireSession()
  await api.updateBrand(id, { logo: null })
  refresh(id)
}

export async function deleteBrand(id: number): Promise<void> {
  await requireSession()

  // Refused by the API while branches still point here, with a message
  // written to be shown as-is.
  await api.deleteBrand(id)

  refresh()
  redirect('/brands')
}

/** A URL-safe slug from a name; Myanmar-only names fall back to a stamped one. */
function slugify(name: string | undefined): string {
  const slug = (name ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || `brand-${Date.now()}`
}

/**
 * Turns a suggested group (lib/branch-groups.ts) into a brand in one step: the
 * shared name becomes the brand, every place in the group points at it, and a
 * place named "Shwe Ba Sanchaung" becomes "Shwe Ba" with the branch name
 * "Sanchaung" - otherwise it would read "Shwe Ba Sanchaung · …" forever.
 *
 * The brand takes the first description, website and links it finds among the
 * places; each place keeps its own as well, and those still win on its page.
 * Everything is editable afterwards, which is where this lands.
 */
export async function makeBrandFromGroup(placeIds: number[]): Promise<void> {
  await requireSession()

  const places = await Promise.all(placeIds.map((id) => api.getPlace(id)))
  // Recomputed from the rows as they are now, not trusted from the page: a
  // place may have been renamed or given a brand since the list was drawn.
  const group = findBranchGroups(places).find((candidate) => candidate.places.length === places.length)
  if (!group) throw new Error('These places no longer look like one business - reload the page.')

  const shared = {
    description: places.find((place) => place.description)?.description ?? null,
    website: places.find((place) => place.website)?.website ?? null,
    links: places.find((place) => place.links?.length)?.links ?? [],
  }

  const base = slugify(group.name.en ?? Object.values(group.name)[0])
  let brand
  try {
    brand = await api.createBrand({ slug: base, name: group.name, ...shared })
  } catch (error) {
    // A place or an earlier brand may already have the obvious slug.
    if (!(error instanceof api.ApiError) || !/slug/i.test(error.message)) throw error
    brand = await api.createBrand({ slug: `${base}-brand`.slice(0, 80), name: group.name, ...shared })
  }

  for (const place of places) {
    const name = { ...place.name }
    const branch: Record<string, string> = {}
    for (const [locale, brandName] of Object.entries(group.name)) {
      const rest = place.name[locale] ? remainder(place.name[locale]!, brandName) : null
      if (rest) {
        branch[locale] = rest
        name[locale] = brandName
      }
    }
    await api.updatePlace(place.id, {
      brand_id: brand.id,
      ...(Object.keys(branch).length > 0 ? { name, branch } : {}),
    })
  }

  refresh(brand.id)
  redirect(`/brands/${brand.id}`)
}
