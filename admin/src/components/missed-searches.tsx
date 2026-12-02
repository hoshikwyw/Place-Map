import Link from 'next/link'
import type { SearchMiss } from '@place-map/shared'
import { dismissMiss } from '@/actions/search-misses'
import { exactTime, when } from '@/lib/activity'
import { PendingButton } from './form-parts'
import { Card } from './ui'

/**
 * Searches that found nothing, one row each: how often, where it was asked,
 * when last - and what to do about it. "Check places" first, because the
 * place is often there under another spelling; then "Add place" with the
 * words as its name; then Done or Ignore to take it off the list.
 */
export function MissedSearches({ misses, now }: { misses: SearchMiss[]; now: Date }) {
  return (
    <Card flush>
      <ul className="divide-y divide-[var(--color-line)]">
        {misses.map((miss) => (
          <Row key={miss.term} miss={miss} now={now} />
        ))}
      </ul>
    </Card>
  )
}

function Row({ miss, now }: { miss: SearchMiss; now: Date }) {
  const where = [
    miss.search_count > 0 && `${miss.search_count} in search`,
    miss.assistant_count > 0 && `${miss.assistant_count} asked in chat or the bot`,
  ].filter(Boolean)

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-5">
      <span
        className="min-w-10 shrink-0 text-center text-2xl font-extrabold tabular-nums text-[var(--color-accent)]"
        aria-label={`${miss.total} ${miss.total === 1 ? 'time' : 'times'}`}
      >
        {miss.total}
      </span>

      <div className="min-w-0 flex-1 basis-48">
        <p className="break-words font-bold">“{miss.term}”</p>
        <p className="mt-0.5 text-xs text-[var(--color-muted)]">
          {where.join(' · ')} · last{' '}
          <time dateTime={miss.last_at} title={exactTime(miss.last_at)}>
            {when(miss.last_at, now)}
          </time>
        </p>
      </div>

      {/* Under the words on a phone, all four in one row; beside them from sm up. */}
      <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:gap-2">
        <Link href={`/places?q=${encodeURIComponent(miss.term)}`} className="btn btn-ghost h-9 px-2.5 text-sm sm:px-3" aria-label={`Check places for “${miss.term}”`}>
          Check<span className="hidden sm:inline">&nbsp;places</span>
        </Link>
        <Link href={`/places/new?name=${encodeURIComponent(miss.term)}`} className="btn btn-secondary h-9 px-2.5 text-sm sm:px-3">
          Add place
        </Link>
        <form action={dismissMiss.bind(null, miss.term, false)}>
          <PendingButton variant="ghost" className="h-9 px-2.5 text-sm sm:px-3" aria-label={`Mark “${miss.term}” done`}>
            Done
          </PendingButton>
        </form>
        <form action={dismissMiss.bind(null, miss.term, true)}>
          <PendingButton
            variant="ghost"
            className="h-9 border-transparent px-2.5 text-sm text-[var(--color-muted)] sm:px-3"
            aria-label={`Ignore “${miss.term}” for good`}
            title="Never show this one again"
          >
            Ignore
          </PendingButton>
        </form>
      </div>
    </li>
  )
}
