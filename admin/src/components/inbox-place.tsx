import Link from 'next/link'
import type { InboxPlace } from '@place-map/shared'
import { imageUrl } from '@/lib/image-url'
import { LOCALES } from '@/lib/form'

/**
 * The place a review or suggestion is about: its photo, its name and branch,
 * and a way into its editor - where acting on a correction actually happens.
 *
 * The place arrives with the row (the admin lists join it), so the inbox no
 * longer loads the whole directory to look one name up.
 */
export function InboxPlaceLine({ place, placeId }: { place: InboxPlace | null | undefined; placeId: number | null }) {
  if (placeId === null) {
    // The column is set null when a place is deleted, so the message outlives
    // what it was about.
    return <p className="text-sm text-[var(--color-muted)]">About a place that has since been deleted.</p>
  }

  const primary = LOCALES[0] ?? 'en'
  const name = place ? (place.name[primary] ?? Object.values(place.name)[0] ?? place.slug) : `place ${placeId}`
  const branch = place?.branch ? (place.branch[primary] ?? Object.values(place.branch)[0]) : undefined
  // The first photo by sort order: the one the public card shows.
  const cover = place ? [...place.images].sort((a, b) => a.sort_order - b.sort_order)[0] : undefined
  const src = imageUrl(cover?.storage_path)

  return (
    <Link
      href={`/places/${placeId}`}
      className="group mt-1 flex items-center gap-3 rounded-md border border-[var(--color-line)] p-2 pr-3 transition hover:border-[var(--color-accent)]"
    >
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[var(--color-tint-soft)]">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        ) : (
          '📍'
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold group-hover:text-[var(--color-accent)]">
          {name}
          {branch && <span className="font-semibold text-[var(--color-muted)]"> · {branch}</span>}
        </span>
        <span className="block truncate text-xs text-[var(--color-muted)]">{place?.slug ?? 'not found'}</span>
      </span>
      <span className="shrink-0 text-xs font-bold text-[var(--color-accent)]">Edit place →</span>
    </Link>
  )
}
