import Link from 'next/link'
import { ACTIVITY_TABLES, type ActivityTable } from '@place-map/shared'
import { dayHeading, type ActivityGroup } from '@/lib/activity'
import { loadActivity } from '@/lib/activity-lookup'
import { ActivityList } from '@/components/activity-list'
import { Card, Empty, PageHeader } from '@/components/ui'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 60

/** The filter chips: what a person calls each table. */
const KINDS: { table?: ActivityTable; label: string }[] = [
  { label: 'All' },
  { table: 'places', label: 'Places' },
  { table: 'place_images', label: 'Photos' },
  { table: 'reviews', label: 'Reviews' },
  { table: 'suggestions', label: 'Suggestions' },
  { table: 'brands', label: 'Brands' },
  { table: 'categories', label: 'Categories' },
  { table: 'amenities', label: 'Amenities' },
]

type Params = { table?: string; before?: string; place?: string }

function activityUrl(change: Params): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(change)) if (value) search.set(key, value)
  const query = search.toString()
  return query ? `/activity?${query}` : '/activity'
}

/** Days, newest first, each with its entries - the log reads like a diary. */
function byDay(groups: ActivityGroup[], now: Date): { day: string; groups: ActivityGroup[] }[] {
  const days: { day: string; groups: ActivityGroup[] }[] = []
  for (const group of groups) {
    const day = dayHeading(group.at, now)
    const last = days[days.length - 1]
    if (last?.day === day) last.groups.push(group)
    else days.push({ day, groups: [group] })
  }
  return days
}

/**
 * Everything editors changed, newest first: every save, bulk change, publish
 * and delete, with what each field was before. Written by the database
 * (db/migrations/0013_activity.sql), so nothing done here escapes it.
 */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams
  const table = ACTIVITY_TABLES.includes(params.table as ActivityTable) ? (params.table as ActivityTable) : undefined
  const before = Number(params.before) > 0 ? Number(params.before) : undefined
  const placeId = Number(params.place) > 0 ? Number(params.place) : undefined

  const log = await loadActivity({ table, before, placeId, limit: PAGE_SIZE })
  const now = new Date()

  return (
    <>
      <PageHeader title="Activity" />

      {/* One place's history arrives here from its editor; say so, and offer the way out. */}
      {placeId && (
        <p className="mb-4 text-sm text-[var(--color-muted)]">
          Showing one place’s history.{' '}
          <Link href={activityUrl({ table: params.table })} className="font-semibold text-[var(--color-accent)] hover:underline">
            Show everything
          </Link>
        </p>
      )}

      <nav aria-label="What to show" className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4">
        {KINDS.map((kind) => (
          <Link
            key={kind.label}
            href={activityUrl({ table: kind.table, place: params.place })}
            aria-current={kind.table === table ? 'page' : undefined}
            className="btn btn-ghost btn-tab h-9 shrink-0 px-3.5 text-sm"
          >
            {kind.label}
          </Link>
        ))}
      </nav>

      {!log ? (
        <Card>
          <p className="font-semibold">The activity log could not be loaded.</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            It needs the database change in db/migrations/0013_activity.sql and an API deployed with it. Everything else in
            the dashboard works without it.
          </p>
        </Card>
      ) : log.groups.length === 0 ? (
        <Card>
          <Empty>{before ? 'Nothing older than this.' : 'Nothing changed yet. Edits made from now on show up here.'}</Empty>
        </Card>
      ) : (
        <div className="space-y-6">
          {byDay(log.groups, now).map(({ day, groups }) => (
            <section key={day}>
              <h2 className="mb-2 text-sm font-bold text-[var(--color-muted)]">{day}</h2>
              <ActivityList groups={groups} lookup={log.lookup} now={now} />
            </section>
          ))}
        </div>
      )}

      {log && (before || log.next) && (
        <nav className="mt-4 flex items-center justify-between text-sm">
          {before ? (
            <Link href={activityUrl({ table: params.table, place: params.place })} className="hover:underline">
              « Newest
            </Link>
          ) : (
            <span />
          )}
          {log.next ? (
            <Link
              href={activityUrl({ table: params.table, place: params.place, before: String(log.next) })}
              className="hover:underline"
            >
              Older »
            </Link>
          ) : (
            <span className="text-[var(--color-muted)] opacity-50">Older »</span>
          )}
        </nav>
      )}
    </>
  )
}
