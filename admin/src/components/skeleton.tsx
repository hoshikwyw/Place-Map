import type { ReactNode } from 'react'

/**
 * What a dashboard screen looks like while its data is on the way - shown by
 * the loading.tsx beside each page the moment a link is clicked, instead of
 * the old screen sitting there until the API answered.
 *
 * Each skeleton has the shape of the page it stands in for (the same header,
 * toolbar and card grid), so nothing jumps when the real one arrives.
 *
 * The public site deliberately has no loading.tsx: streaming a route sends its
 * status early, so a missing place stopped being a real 404. The dashboard is
 * private and never indexed, so that trade does not apply here.
 */

/** One grey block with a light sweeping across it (.skeleton in globals.css). */
export function Bone({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`skeleton block ${className}`} />
}

/** Announced once to a screen reader; the bones themselves are hidden from it. */
function Loading({ children }: { children: ReactNode }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading…</span>
      {children}
    </div>
  )
}

/** The page header: a real title when the page's name is known, a bone when it is not. */
function Header({ title, actions = 1 }: { title?: string; actions?: number }) {
  return (
    <div className="mb-6 flex items-center justify-between gap-4">
      {title ? (
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
      ) : (
        <Bone className="h-8 w-56 rounded-md sm:h-9" />
      )}
      <div className="flex gap-2">
        {Array.from({ length: actions }, (_, index) => (
          <Bone key={index} className="h-11 w-28 rounded-full" />
        ))}
      </div>
    </div>
  )
}

/** A RecordCard (components/record-card.tsx) without its data. */
function CardBone({ lines = 2 }: { lines?: number }) {
  return (
    <li className="flex items-start gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4">
      <Bone className="size-14 shrink-0 rounded-md" />
      <span className="min-w-0 flex-1 space-y-2 pt-1">
        <Bone className="h-4 w-3/4 rounded" />
        <Bone className="h-3 w-1/2 rounded" />
        {lines > 2 && (
          <span className="flex gap-1.5 pt-1">
            <Bone className="h-5 w-12 rounded-full" />
            <Bone className="h-5 w-16 rounded-full" />
          </span>
        )}
      </span>
    </li>
  )
}

/**
 * A list of records in the card grid: places, brands, categories, amenities.
 * `search` adds the places screen's search row.
 */
export function GridSkeleton({
  title,
  cards = 9,
  search = false,
  lines = 2,
}: {
  title: string
  cards?: number
  search?: boolean
  lines?: number
}) {
  return (
    <Loading>
      <Header title={title} />
      {search && (
        <div className="mb-4 flex gap-2">
          <Bone className="h-11 flex-1 rounded-full" />
          <Bone className="h-11 w-48 shrink-0 rounded-full" />
          <Bone className="size-11 shrink-0 rounded-full" />
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 [&>li]:min-w-0">
        {Array.from({ length: cards }, (_, index) => (
          <CardBone key={index} lines={lines} />
        ))}
      </ul>
    </Loading>
  )
}

/** A queue of message cards, one under the other: reviews, suggestions. */
export function QueueSkeleton({ title, rows = 4 }: { title: string; rows?: number }) {
  return (
    <Loading>
      <Header title={title} actions={0} />
      <div className="mb-4 flex gap-2">
        {Array.from({ length: 3 }, (_, index) => (
          <Bone key={index} className="h-9 w-24 rounded-full" />
        ))}
      </div>
      <ul className="space-y-3">
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="surface space-y-3 p-6">
            <div className="flex items-center gap-2">
              <Bone className="h-4 w-40 rounded" />
              <Bone className="h-5 w-14 rounded-full" />
            </div>
            <Bone className="h-3.5 w-full rounded" />
            <Bone className="h-3.5 w-5/6 rounded" />
            <div className="flex gap-2 pt-2">
              <Bone className="h-10 w-24 rounded-full" />
              <Bone className="h-10 w-24 rounded-full" />
            </div>
          </li>
        ))}
      </ul>
    </Loading>
  )
}

/** One field: its label, and the box - or two, one per language. */
function FieldBone({ tall = false, localized = false }: { tall?: boolean; localized?: boolean }) {
  const box = `${tall ? 'h-24' : 'h-11'} w-full rounded-[var(--brand-radius-md,14px)]`
  return (
    <div className="space-y-2">
      <Bone className="h-3.5 w-24 rounded" />
      {localized ? (
        <div className="space-y-2">
          {['en', 'my'].map((locale) => (
            <div key={locale} className="flex items-center gap-3">
              <Bone className="h-3 w-6 shrink-0 rounded" />
              <Bone className={box} />
            </div>
          ))}
        </div>
      ) : (
        <Bone className={box} />
      )}
    </div>
  )
}

/** An editor: header, then a form in sections. `media` adds the photo strip a place has. */
export function FormSkeleton({ sections = 3, media = false }: { sections?: number; media?: boolean }) {
  return (
    <Loading>
      <Header actions={2} />
      {media && (
        <div className="surface mb-6 p-6">
          <Bone className="mb-4 h-4 w-20 rounded" />
          <div className="flex gap-3">
            {Array.from({ length: 4 }, (_, index) => (
              <Bone key={index} className="aspect-[4/3] w-32 rounded-md" />
            ))}
          </div>
        </div>
      )}
      <div className="surface space-y-6 p-6">
        {Array.from({ length: sections }, (_, index) => (
          <section
            key={index}
            className="space-y-5 border-t border-[var(--color-line)] pt-6 first-of-type:border-0 first-of-type:pt-0"
          >
            <Bone className="h-4 w-32 rounded" />
            <FieldBone localized />
            {index === 0 ? <FieldBone /> : <FieldBone tall={index === 1} localized={index === 1} />}
          </section>
        ))}
        <div className="flex justify-end border-t border-[var(--color-line)] pt-6">
          <Bone className="h-11 w-28 rounded-full" />
        </div>
      </div>
    </Loading>
  )
}

/**
 * The small turning ring a button shows while its action runs - so a slow
 * save reads as "working", not as a click that missed.
 */
export function Spinner({ className = 'size-4' }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" className={`spinner shrink-0 ${className}`}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

/** The overview: groups of number tiles, then the per-category bars. */
export function OverviewSkeleton() {
  const tiles = (count: number, columns: string) => (
    <div className={`grid gap-3 ${columns}`}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4">
          <Bone className="size-11 shrink-0 rounded-full" />
          <Bone className="h-4 flex-1 rounded" />
        </div>
      ))}
    </div>
  )
  return (
    <Loading>
      <Header title="Overview" />
      <div className="space-y-8">
        <div className="space-y-3">
          <Bone className="h-4 w-36 rounded" />
          {tiles(2, 'sm:grid-cols-2')}
        </div>
        <div className="space-y-3">
          <Bone className="h-4 w-28 rounded" />
          {tiles(5, 'sm:grid-cols-2 lg:grid-cols-3')}
        </div>
        <div className="surface space-y-4 p-5">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-3">
              <Bone className="size-7 shrink-0 rounded-md" />
              <Bone className="h-4 w-36 shrink-0 rounded" />
              <Bone className="h-2 flex-1 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  )
}

/** The activity log: filter chips, then entries - a dot, a sentence, a time. */
export function ActivitySkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <Loading>
      <Header title="Activity" actions={0} />
      <div className="mb-4 flex gap-2">
        {Array.from({ length: 5 }, (_, index) => (
          <Bone key={index} className="h-9 w-20 rounded-full" />
        ))}
      </div>
      <Bone className="mb-2 h-4 w-16 rounded" />
      <div className="surface divide-y divide-[var(--color-line)]">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-start gap-3 px-5 py-3.5">
            <Bone className="size-7 shrink-0 rounded-full" />
            <span className="min-w-0 flex-1 space-y-2 pt-1">
              <Bone className={`h-3.5 rounded ${index % 3 === 0 ? 'w-2/3' : 'w-1/2'}`} />
              {index % 2 === 0 && <Bone className="h-3 w-1/3 rounded" />}
            </span>
            <Bone className="mt-1 h-3 w-16 shrink-0 rounded" />
          </div>
        ))}
      </div>
    </Loading>
  )
}

/** /searches: the explanation, then rows of count, words and buttons. */
export function SearchesSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Loading>
      <Header title="Searches" actions={0} />
      <Bone className="mb-4 h-4 w-3/4 max-w-xl rounded" />
      <div className="surface divide-y divide-[var(--color-line)]">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-5 py-3.5">
            <Bone className="h-7 w-10 shrink-0 rounded" />
            <span className="min-w-0 flex-1 space-y-2">
              <Bone className={`h-4 rounded ${index % 2 === 0 ? 'w-1/3' : 'w-1/4'}`} />
              <Bone className="h-3 w-1/2 rounded" />
            </span>
            <Bone className="hidden h-9 w-64 shrink-0 rounded sm:block" />
          </div>
        ))}
      </div>
    </Loading>
  )
}
