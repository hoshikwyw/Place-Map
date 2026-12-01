import Link from 'next/link'
import type { ReactNode } from 'react'
import { getStats, type Stats } from '@/lib/api'
import { LOCALES } from '@/lib/form'
import { aLanguageName } from '@/lib/languages'
import { Card, PageHeader } from '@/components/ui'

export const dynamic = 'force-dynamic'

/**
 * The first screen after signing in: what is waiting, and what the directory
 * is still missing. Every number is a link to the list it counts - the same
 * filter on both sides (api/src/lib/place-gaps.ts), so "2 without a photo"
 * opens a list of exactly two.
 */
export default async function OverviewPage() {
  let stats: Stats | null = null
  try {
    stats = await getStats()
  } catch {
    // An API older than this page has no /admin/stats. The rest of the
    // dashboard still works, so say so rather than showing an error screen.
  }

  return (
    <>
      <PageHeader
        title="Overview"
        action={
          <Link href="/places/new" className="btn btn-primary">
            New place
          </Link>
        }
      />

      {stats ? <Numbers stats={stats} /> : <Unavailable />}
    </>
  )
}

function Numbers({ stats }: { stats: Stats }) {
  const primary = LOCALES[0] ?? 'en'
  const busiest = Math.max(1, ...stats.categories.map((category) => category.places))

  return (
    <div className="space-y-8">
      <Section title="Waiting for you">
        <div className="grid gap-3 sm:grid-cols-2">
          <Tile href="/reviews" count={stats.reviews_waiting} label="reviews to publish or hide" done="No reviews waiting" />
          <Tile href="/suggestions" count={stats.suggestions_new} label="unread suggestions" done="No unread suggestions" />
        </div>
      </Section>

      <Section title="Still missing" hint="Places a visitor sees with something absent. Each opens the list of them.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Tile href="/places?missing=photo" count={stats.missing.photo} label="without a photo" done="Every place has a photo" />
          <Tile href="/places?missing=map" count={stats.missing.map} label="without a map pin" done="Every place is on the map" />
          {LOCALES.map((locale) => (
            <Tile
              key={locale}
              href={`/places?missing=name:${locale}`}
              count={stats.missing.name[locale] ?? 0}
              label={`without ${aLanguageName(locale)} name`}
              done={`Every place has ${aLanguageName(locale)} name`}
            />
          ))}
          <Tile
            href="/places?status=hidden"
            count={stats.places.hidden}
            label="hidden from visitors"
            done="Nothing hidden"
            // Hidden is a choice, not a gap: counted, but not flagged.
            neutral
          />
        </div>
      </Section>

      <Section title="The directory">
        <div className="grid grid-cols-3 gap-3">
          <Figure
            href="/places"
            value={stats.places.live}
            label="live places"
            sub={stats.places.hidden > 0 ? `+ ${stats.places.hidden} hidden` : undefined}
          />
          <Figure href="/brands" value={stats.brands} label="brands" />
          <Figure href="/categories" value={stats.categories.length} label="categories" />
        </div>
      </Section>

      {stats.categories.length > 0 && (
        <Section title="Places by category">
          <Card flush>
            <ul className="divide-y divide-[var(--color-line)]">
              {stats.categories.map((category) => (
                <li key={category.id}>
                  <Link
                    href={`/places?category=${category.id}`}
                    className="group flex items-center gap-3 px-4 py-3 transition hover:bg-[var(--color-raised)] sm:px-5"
                  >
                    <span aria-hidden className="w-7 shrink-0 text-center text-xl">
                      {category.icon || '📍'}
                    </span>
                    <span className="w-36 min-w-0 shrink-0 sm:w-48">
                      <span className="block truncate text-sm font-bold group-hover:text-[var(--color-accent)]">
                        {category.name[primary] ?? Object.values(category.name)[0] ?? category.slug}
                      </span>
                      {(!category.is_active || category.hidden > 0) && (
                        <span className="block truncate text-xs text-[var(--color-muted)]">
                          {!category.is_active ? 'category hidden' : `${category.hidden} hidden`}
                        </span>
                      )}
                    </span>
                    {/* The bar: how this category compares with the biggest. */}
                    <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--color-tint-soft)]">
                      <span
                        className={`block h-full rounded-full ${category.is_active ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-muted)]'}`}
                        style={{ width: `${(category.places / busiest) * 100}%` }}
                      />
                    </span>
                    <span className="w-10 shrink-0 text-right text-sm font-bold tabular-nums">{category.places}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      )}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-bold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-[var(--color-muted)]">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

/**
 * One thing to do: how many, what they are, and a way to them. Zero is said
 * in words ("Every place has a photo") - a big 0 reads as missing data.
 */
function Tile({
  href,
  count,
  label,
  done,
  neutral = false,
}: {
  href: string
  count: number
  label: string
  done: string
  neutral?: boolean
}) {
  const clear = count === 0
  return (
    <Link
      href={href}
      className="group flex items-center gap-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 transition hover:-translate-y-0.5 hover:border-[var(--color-accent)]"
    >
      {clear ? (
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--color-success-soft)] text-lg font-bold text-[var(--color-success)]"
        >
          ✓
        </span>
      ) : (
        <span
          className={`min-w-11 shrink-0 text-center text-3xl font-extrabold tabular-nums ${
            neutral ? 'text-[var(--color-ink)]' : 'text-[var(--color-accent)]'
          }`}
        >
          {count}
        </span>
      )}
      <span className="min-w-0 flex-1 text-sm">
        <span className={`block font-semibold ${clear ? 'text-[var(--color-muted)]' : ''}`}>{clear ? done : label}</span>
      </span>
      {!clear && (
        <span aria-hidden className="shrink-0 text-[var(--color-muted)] transition group-hover:translate-x-0.5 group-hover:text-[var(--color-accent)]">
          →
        </span>
      )}
    </Link>
  )
}

/** A plain total. */
function Figure({ href, value, label, sub }: { href: string; value: number; label: string; sub?: string }) {
  return (
    <Link
      href={href}
      className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 transition hover:border-[var(--color-accent)]"
    >
      <span className="block text-2xl font-extrabold tabular-nums sm:text-3xl">{value}</span>
      <span className="mt-0.5 block text-sm text-[var(--color-muted)]">
        {label}
        {sub && <span className="hidden sm:inline"> {sub}</span>}
      </span>
    </Link>
  )
}

function Unavailable() {
  return (
    <Card>
      <p className="font-semibold">The numbers could not be loaded.</p>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        The API may be older than this dashboard - deploy the API, then reload. Everything else works:{' '}
        <Link href="/places" className="font-semibold text-[var(--color-accent)] hover:underline">
          go to Places
        </Link>
        .
      </p>
    </Card>
  )
}
