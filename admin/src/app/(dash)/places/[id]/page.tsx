import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPlace, listAmenities, listBrands, listCategories, listImages, ApiError, type PlaceRow } from '@/lib/api'
import { env } from '@/lib/env'
import { LOCALES } from '@/lib/form'
import { loadActivity } from '@/lib/activity-lookup'
import { ActivityList } from '@/components/activity-list'
import { PlaceForm } from './form'
import { ImageManager } from './images'

export const dynamic = 'force-dynamic'

/** The latest entries under the editor; the rest are on /activity?place=. */
const HISTORY_SHOWN = 8
const HISTORY_ROWS = 40

async function findPlace(id: number): Promise<PlaceRow | null> {
  try {
    return await getPlace(id)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

/**
 * A new branch, copied from an existing one: everything a branch usually
 * shares - category, name, brand, hours, price, amenities, the contact links -
 * and none of what makes it a different place: its slug, address, pin, phone,
 * branch name, rating, and being closed for now. Photos are not copied; they are of the other place.
 *
 * When the source is already a branch, its own description, website and links
 * are left out too: those are what made that branch different from its brand
 * ("the one with the garden upstairs"), and left empty the new branch shows
 * the brand's. An independent place keeps them - it has no brand to fall
 * back to yet.
 */
function asTemplate(source: PlaceRow): PlaceRow {
  const branch = source.brand_id != null
  return {
    ...source,
    description: branch ? null : source.description,
    website: branch ? null : source.website,
    links: branch ? [] : source.links,
    id: 0,
    slug: '',
    branch: null,
    address: null,
    lat: null,
    lng: null,
    phone: null,
    closure: null,
    rating: null,
    rating_count: 0,
    images: undefined,
  }
}

export default async function PlacePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string; name?: string }>
}) {
  const { id } = await params
  const [categories, amenities, brands] = await Promise.all([listCategories(), listAmenities(), listBrands()])

  if (id === 'new') {
    // "Add another branch" lands here with ?from=<id>; "Add this place" in the
    // suggestions inbox with ?name=<what the visitor typed>.
    const query = await searchParams
    const from = Number(query.from)
    const source = Number.isInteger(from) && from > 0 ? await findPlace(from) : null

    return (
      <PlaceForm
        locales={LOCALES}
        categories={categories}
        amenities={amenities}
        brands={brands}
        template={source ? asTemplate(source) : undefined}
        // Trimmed and bounded like the suggestion it came from.
        suggestedName={query.name?.trim().slice(0, 120) || undefined}
      />
    )
  }

  const numericId = Number(id)
  if (!Number.isInteger(numericId)) notFound()

  const place = await findPlace(numericId)
  if (!place) notFound()

  // Images are only meaningful once the place exists, so this half of the
  // screen appears on edit and not on create. So is its history.
  const [images, history] = await Promise.all([
    listImages(numericId),
    loadActivity({ placeId: numericId, limit: HISTORY_ROWS }),
  ])

  return (
    <>
      <PlaceForm
        locales={LOCALES}
        categories={categories}
        amenities={amenities}
        brands={brands}
        place={place}
        media={
          // The CDN base is a server-only env value, so it is handed down as a
          // prop rather than read inside the client component. Null until
          // ImageKit is configured, which switches upload off.
          <ImageManager
            placeId={place.id}
            placeSlug={place.slug}
            images={images}
            endpoint={env.imagekit?.endpoint ?? null}
          />
        }
      />

      {/* Unavailable (an API without the log) shows nothing rather than an
          error: the editor above is what this screen is for. */}
      {history && history.groups.length > 0 && (
        <section className="mt-8">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 className="text-base font-bold">History</h2>
            <Link
              href={`/activity?place=${place.id}`}
              className="text-sm font-semibold text-[var(--color-accent)] hover:underline"
            >
              All of it →
            </Link>
          </div>
          <ActivityList groups={history.groups.slice(0, HISTORY_SHOWN)} lookup={history.lookup} now={new Date()} />
        </section>
      )}
    </>
  )
}
