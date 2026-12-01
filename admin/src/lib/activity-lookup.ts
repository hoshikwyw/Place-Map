import 'server-only'
import type { ActivityGroup, Lookup } from './activity'
import { groupActivity } from './activity'
import { listActivity, listAmenities, listBrands, listCategories } from './api'
import { LOCALES } from './form'

/**
 * The names the log's ids stand for - "Moved to Cafes", not "to category 3".
 * Each list may fail on its own without taking the log down: a missing name
 * falls back to the id.
 */
export async function loadLookup(): Promise<Lookup> {
  const primary = LOCALES[0] ?? 'en'
  const [categories, brands, amenities] = await Promise.all([
    listCategories().catch(() => []),
    listBrands().catch(() => []),
    listAmenities().catch(() => []),
  ])
  const named = (name: Record<string, string>, slug: string) => name[primary] ?? Object.values(name)[0] ?? slug
  return {
    primary,
    categories: new Map(categories.map((row) => [row.id, named(row.name, row.slug)])),
    brands: new Map(brands.map((row) => [row.id, named(row.name, row.slug)])),
    amenities: new Map(amenities.map((row) => [row.slug, named(row.name, row.slug)])),
  }
}

/**
 * One page of the log, grouped, with the names it needs - or null when the
 * API cannot give it (an API deployed before the log, or a database the
 * migration has not reached yet). The pages showing it say so and carry on.
 */
export async function loadActivity(
  options: Parameters<typeof listActivity>[0],
): Promise<{ groups: ActivityGroup[]; next: number | null; lookup: Lookup } | null> {
  try {
    const [page, lookup] = await Promise.all([listActivity(options), loadLookup()])
    return { groups: groupActivity(page.entries), next: page.next, lookup }
  } catch {
    return null
  }
}
