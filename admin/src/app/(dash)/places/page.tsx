import Link from 'next/link'
import { BULK_PLACES_MAX, activeClosure } from '@place-map/shared'
import { TIME_ZONE } from '@/lib/activity'
import { listBrands, listCategories, listPlaces } from '@/lib/api'
import { imageUrl } from '@/lib/image-url'
import { LOCALES } from '@/lib/form'
import { languageName } from '@/lib/languages'
import { bulkUpdatePlaces, matchingPlaceIds } from '@/actions/places'
import { BarButton, BarDivider, BulkItem, BulkSelect } from '@/components/bulk-select'
import { BulkClose } from '@/components/bulk-close'
import { Rating } from '@/components/rating'
import { CardGrid, RecordCard } from '@/components/record-card'
import { Select } from '@/components/select'
import { Badge, Card, Empty, Input, PageHeader } from '@/components/ui'

export const dynamic = 'force-dynamic'

function SearchIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4.5"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

const PAGE_SIZE = 50

type Params = { q?: string; category?: string; page?: string; status?: string; missing?: string }

/**
 * The quick filters above the list - what the overview's numbers link to.
 * `missing` takes the API's values: photo, map, hours, phone, address,
 * name:<locale>, and stale (not checked for STALE_DAYS).
 */
function quickFilters(): { label: string; status?: 'hidden' | 'live' | 'closed'; missing?: string }[] {
  return [
    // Live only, as the overview counts them: a hidden place is nobody's to visit.
    { label: 'To check', status: 'live', missing: 'stale' },
    { label: 'Hidden', status: 'hidden' },
    { label: 'Closed for now', status: 'closed' },
    { label: 'No photo', missing: 'photo' },
    { label: 'No map pin', missing: 'map' },
    { label: 'No hours', missing: 'hours' },
    { label: 'No phone', missing: 'phone' },
    { label: 'No address', missing: 'address' },
    ...LOCALES.map((locale) => ({ label: `No ${languageName(locale)} name`, missing: `name:${locale}` })),
  ]
}

/** Only values the API knows: anything else in the URL is dropped, not sent on as a 400. */
function readFilters(params: Params) {
  const status = (['live', 'hidden', 'closed'] as const).find((value) => value === params.status)
  const missing =
    ['photo', 'map', 'hours', 'phone', 'address', 'stale'].includes(params.missing ?? '') ||
    LOCALES.some((locale) => params.missing === `name:${locale}`)
      ? params.missing
      : undefined
  return { status, missing }
}

/** The list's URL with these filters, keeping the search and category. */
function placesUrl(params: Params, change: Partial<Params>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries({ q: params.q, category: params.category, status: params.status, missing: params.missing, ...change })) {
    if (value) search.set(key, value)
  }
  const query = search.toString()
  return query ? `/places?${query}` : '/places'
}

export default async function PlacesPage({
  searchParams,
}: {
  searchParams: Promise<Params>
}) {
  const params = await searchParams
  const page = Math.max(1, Number(params.page ?? 1) || 1)
  const categoryId = params.category ? Number(params.category) : undefined
  const { status, missing } = readFilters(params)
  const filter = { categoryId, query: params.q, status, missing }

  // Brands only feed the bulk bar's picker; a failure there must not take
  // the list down with it.
  const [categories, places, brands] = await Promise.all([
    listCategories(),
    listPlaces({ ...filter, page, limit: PAGE_SIZE }),
    listBrands().catch(() => []),
  ])

  const primary = LOCALES[0] ?? 'en'
  const byId = new Map(categories.map((category) => [category.id, category]))
  const label = (category: (typeof categories)[number]) => category.name[primary] ?? category.slug
  const totalPages = Math.max(1, Math.ceil(places.meta.total / places.meta.limit))
  const filtered = Boolean(params.q || params.category || status || missing)
  const quick = quickFilters()
  const activeQuick = quick.find((filter) => filter.status === status && filter.missing === missing)

  return (
    <>
      <PageHeader
        title="Places"
        action={
          <Link
            href="/places/new"
            className="btn btn-primary"
          >
            New place
          </Link>
        }
      />

      {/* A plain GET form: filters end up in the URL, so a filtered list can be
          bookmarked and survives a reload after an edit. role="search" tells a
          screen reader what this group of controls is for. */}
      <form role="search" className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1">
          {/* The icon says "search" before the placeholder is read, and before
              anyone has to guess what the button on the right does. */}
          <span aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--color-muted)]">
            <SearchIcon />
          </span>
          <Input
            type="search"
            name="q"
            aria-label="Search places"
            placeholder="Search all languages…"
            defaultValue={params.q ?? ''}
            className="pl-10"
          />
        </div>

        <Select
          name="category"
          aria-label="Category"
          defaultValue={params.category ?? ''}
          placeholder="All categories"
          options={categories.map((category) => ({ value: String(category.id), label: label(category) }))}
          className="w-48 shrink-0"
        />

        <button
          type="submit"
          aria-label="Search"
          title="Search"
          className="btn btn-primary btn-icon size-11 shrink-0"
        >
          <SearchIcon />
        </button>

        {/* Only when something is filtered: a permanently visible "clear" on an
            unfiltered list is a button that does nothing. A link, not a reset
            button, because the filters live in the URL. */}
        {filtered && (
          <Link
            href="/places"
            className="btn btn-secondary h-11 shrink-0"
          >
            Clear
          </Link>
        )}

        {/* A search keeps the quick filter it was typed under. */}
        {status && <input type="hidden" name="status" value={status} />}
        {missing && <input type="hidden" name="missing" value={missing} />}
      </form>

      {/* Quick filters: what still needs doing. One at a time - "hidden and no
          photo" is two clicks on the overview, not a combination to build. */}
      <nav aria-label="Quick filters" className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4">
        <Link
          href={placesUrl(params, { status: undefined, missing: undefined })}
          aria-current={!status && !missing ? 'page' : undefined}
          className="btn btn-ghost btn-tab h-9 shrink-0 px-3.5 text-sm"
        >
          All
        </Link>
        {quick.map((filter) => (
          <Link
            key={filter.label}
            href={placesUrl(params, { status: filter.status, missing: filter.missing })}
            aria-current={filter === activeQuick ? 'page' : undefined}
            className="btn btn-ghost btn-tab h-9 shrink-0 px-3.5 text-sm"
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      {places.data.length === 0 ? (
        <Card>
          <Empty>
            {params.q
              ? `Nothing matches “${params.q}”.`
              : activeQuick && activeQuick.missing
                ? `Nothing left here - every place has it. 🎉`
                : activeQuick
                  ? activeQuick.status === 'closed'
                    ? 'No place is closed for now.'
                    : 'No hidden places.'
                  : 'No places yet.'}
          </Empty>
        </Card>
      ) : (
        <BulkSelect
          ids={places.data.map((place) => place.id)}
          action={bulkUpdatePlaces}
          noun="place"
          matching={{
            total: places.meta.total,
            count: Math.min(places.meta.total, BULK_PLACES_MAX),
            load: matchingPlaceIds.bind(null, filter),
          }}
          controls={
            <>
              <BarButton op="hide">Hide</BarButton>
              <BarButton op="show">Show</BarButton>
              <BarButton op="checked" undoable={false}>Mark checked</BarButton>
              <BulkClose locales={LOCALES} />
              <BarDivider />
              <span className="flex items-center gap-2">
                <Select
                  name="category_id"
                  aria-label="Category to move them to"
                  placeholder="Category…"
                  options={categories.map((category) => ({ value: String(category.id), label: label(category) }))}
                  className="w-40"
                />
                <BarButton op="category">Move</BarButton>
              </span>
              <span className="flex items-center gap-2">
                <Select
                  name="brand_id"
                  aria-label="Brand to link them to"
                  placeholder="Brand…"
                  options={[
                    { value: 'none', label: 'No brand' },
                    ...brands.map((brand) => ({
                      value: String(brand.id),
                      label: brand.name[primary] ?? Object.values(brand.name)[0] ?? brand.slug,
                    })),
                  ]}
                  className="w-40"
                />
                <BarButton op="brand">Set</BarButton>
              </span>
            </>
          }
        >
          <CardGrid>
            {places.data.map((place) => {
              const category = byId.get(place.category_id)
              // The first photo by sort order: the same one the public card and
              // the bot use, so the dashboard shows what visitors see.
              const cover = [...(place.images ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0]
              return (
                <BulkItem key={place.id} id={place.id} label={place.name[primary] ?? place.slug}>
                  <RecordCard
                    href={`/places/${place.id}`}
                    icon={category?.icon}
                    imageUrl={imageUrl(cover?.storage_path)}
                    // A branch's name alone would read as a duplicate of its
                    // sisters', so its branch name goes beside it.
                    title={
                      (place.name[primary] ?? Object.values(place.name)[0] ?? place.slug) +
                      (place.branch ? ` · ${place.branch[primary] ?? Object.values(place.branch)[0] ?? ''}` : '')
                    }
                    detail={`${category ? label(category) : '—'} · ${place.slug}`}
                    badges={
                      <>
                        <Rating rating={place.rating} count={place.rating_count} />
                        {/* Missing translations are worth surfacing here: they are
                            invisible until someone browses in that language. */}
                        {LOCALES.filter((locale) => !place.name[locale]).map((locale) => (
                          <Badge key={locale} tone="warn">
                            no {locale}
                          </Badge>
                        ))}
                        {!place.is_active && <Badge tone="warn">hidden</Badge>}
                        {activeClosure(place.closure, new Date(), TIME_ZONE) && <Badge tone="warn">closed for now</Badge>}
                        {place.lat == null && <Badge>no map</Badge>}
                        {!cover && <Badge>no photo</Badge>}
                      </>
                    }
                  />
                </BulkItem>
              )
            })}
          </CardGrid>
        </BulkSelect>
      )}

      {totalPages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm">
          <PageLink params={params} page={page - 1} disabled={page <= 1}>
            « Previous
          </PageLink>
          <span className="text-[var(--color-muted)]">
            Page {page} of {totalPages} · {places.meta.total} places
          </span>
          <PageLink params={params} page={page + 1} disabled={page >= totalPages}>
            Next »
          </PageLink>
        </nav>
      )}
    </>
  )
}

function PageLink({
  params,
  page,
  disabled,
  children,
}: {
  params: Params
  page: number
  disabled: boolean
  children: React.ReactNode
}) {
  if (disabled) return <span className="text-[var(--color-muted)] opacity-50">{children}</span>

  return (
    <Link href={placesUrl(params, { page: String(page) })} className="hover:underline">
      {children}
    </Link>
  )
}
