import Link from 'next/link'
import type { BrandRef, PlaceSummary } from '@place-map/shared'
import { t, type Locale } from '@/lib/i18n'
import { OpenNow } from './open-now'
import { CategoryIcon } from './category-icon'

/**
 * A branch's sister branches: the same business at its other locations.
 *
 * Compact rows rather than full cards - the reader is already on one branch
 * and is comparing where the others are and whether they are open, so the
 * address and the open state are the line, with a small photo to recognise
 * the place by.
 *
 * Renders nothing for a place without a brand or the only branch of one.
 */
export function OtherBranches({
  branches,
  brand,
  locale,
  timeZone,
}: {
  /** Absent on a place cached before brands existed - treated as none. */
  branches: PlaceSummary[] | undefined
  /** For the link to the brand's page, where every branch is listed and can be sorted by distance. */
  brand: BrandRef | null
  locale: Locale
  timeZone: string
}) {
  if (!branches || branches.length === 0) return null
  const text = t(locale)

  return (
    <section id="branches" className="scroll-mt-24">
      <h2 className="section-title">{text.branches.others}</h2>

      <ul className="divide-y divide-[var(--color-line)] overflow-hidden rounded-[var(--brand-radius-lg)] border border-[var(--color-line)] bg-[var(--color-surface)]">
        {branches.map((branch) => (
          <li key={branch.id}>
            <Link
              href={`/${locale}/p/${branch.slug}`}
              className="group flex items-center gap-4 p-3 transition hover:bg-[var(--color-raised)] sm:p-4"
            >
              <span className="relative size-16 shrink-0 overflow-hidden rounded-[var(--brand-radius-md)] bg-[var(--color-tint-soft)]">
                {branch.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={branch.image.url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                  />
                ) : (
                  // The card's photo fallback is drawn for a full card; at
                  // this size the category's icon on the sand ground says it.
                  <span className="flex size-full items-center justify-center text-[var(--color-accent)]">
                    <CategoryIcon category={branch.category} size={24} />
                  </span>
                )}
              </span>

              <span className="min-w-0 flex-1">
                {/* The branch's own name is what tells the rows apart; the
                    brand's name is the same on all of them. */}
                <span className="block truncate font-semibold underline-offset-4 group-hover:underline">
                  {branch.branch ?? branch.name}
                </span>
                {branch.address && (
                  <span className="mt-0.5 block truncate text-sm text-[var(--color-muted)]">{branch.address}</span>
                )}
                <span className="mt-1 block">
                  <OpenNow hours={branch.opening_hours} closure={branch.closure} timeZone={timeZone} locale={locale} variant="inline" />
                </span>
              </span>

              <span aria-hidden className="shrink-0 text-[var(--color-muted)] transition group-hover:translate-x-0.5">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {/* Every branch, on a map, sortable by distance: the brand page. */}
      {brand && (
        <Link
          href={`/${locale}/b/${brand.slug}`}
          className="mt-3 inline-block text-sm font-semibold text-[var(--color-accent)] underline-offset-4 hover:underline"
        >
          {text.branches.seeAll(brand.name)} →
        </Link>
      )}
    </section>
  )
}
