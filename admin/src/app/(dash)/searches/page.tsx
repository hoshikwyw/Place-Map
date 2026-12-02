import { SEARCH_MISSES_MAX, type SearchMissList } from '@place-map/shared'
import { listSearchMisses } from '@/lib/api'
import { MissedSearches } from '@/components/missed-searches'
import { Card, Empty, PageHeader } from '@/components/ui'

export const dynamic = 'force-dynamic'

/**
 * What people looked for on the website, the app, the chat panel and the
 * Telegram bot, and did not find (db/migrations/0015_search_misses.sql) -
 * the directory's own to-do list, written by its readers.
 */
export default async function SearchesPage() {
  const list = await listSearchMisses(SEARCH_MISSES_MAX).catch((): SearchMissList | null => null)
  const now = new Date()

  return (
    <>
      <PageHeader title="Searches" />
      <p className="-mt-2 mb-5 max-w-2xl text-sm text-[var(--color-muted)]">
        What people searched for and found nothing, most asked first. Only the words are kept, not who searched.
        Often the place is there under another spelling - <strong>Check places</strong> first. <strong>Done</strong>{' '}
        takes it off until someone misses it again; <strong>Ignore</strong> hides it for good.
      </p>

      {!list ? (
        <Card>
          <p className="font-semibold">The list could not be loaded.</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            Run <code>db/migrations/0015_search_misses.sql</code> in the Supabase SQL editor and deploy the API, then
            reload.
          </p>
        </Card>
      ) : list.terms.length === 0 ? (
        <Card>
          <Empty>Nothing missed. Every search lately found something.</Empty>
        </Card>
      ) : (
        <>
          <MissedSearches misses={list.terms} now={now} />
          {list.total > list.terms.length && (
            <p className="mt-3 text-sm text-[var(--color-muted)]">
              The {list.terms.length} most asked of {list.total}. Clear some and the next ones show here.
            </p>
          )}
        </>
      )}
    </>
  )
}
