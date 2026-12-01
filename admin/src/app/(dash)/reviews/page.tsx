import Link from 'next/link'
import { bulkReviews, publish, remove } from '@/actions/reviews'
import { listReviews } from '@/lib/api'
import { BarButton, BarDivider, BulkRow, BulkSelect, BulkTick } from '@/components/bulk-select'
import { InboxPlaceLine } from '@/components/inbox-place'
import { Badge, Card, Empty, PageHeader } from '@/components/ui'
import { DeleteButton } from '@/components/form-parts'
import { ActionButton } from '../suggestions/action-button'

export const dynamic = 'force-dynamic'

const TABS = ['waiting', 'published', 'all'] as const
type Tab = (typeof TABS)[number]

const TAB_LABEL: Record<Tab, string> = {
  waiting: 'Waiting',
  published: 'Published',
  all: 'Everything',
}

const WHEN = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

function isTab(value: string | undefined): value is Tab {
  return TABS.includes((value ?? '') as Tab)
}

/** Filled stars then hollow ones - readable at a glance down a column. */
function Stars({ rating }: { rating: number }) {
  return (
    <span
      className="text-[var(--color-star)]"
      aria-label={`${rating} out of 5`}
      title={`${rating} out of 5`}
    >
      {'★'.repeat(rating)}
      <span className="text-[var(--color-line)]">{'★'.repeat(5 - rating)}</span>
    </span>
  )
}

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const { tab: raw } = await searchParams
  const tab: Tab = isTab(raw) ? raw : 'waiting'

  // Each review arrives with its place (name, branch, photo) - the list joins it.
  const reviews = await listReviews(tab === 'all' ? undefined : tab === 'published')

  return (
    <>
      <PageHeader title="Reviews" />

      <p className="mb-4 text-sm text-[var(--color-muted)]">
        Nothing here is visible to anyone until you publish it. Publishing also moves the
        place&rsquo;s rating &mdash; it is recomputed from its published reviews, so a place whose
        only published review is three stars shows 3.0, whatever was there before.
      </p>

      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map((value) => (
          <Link
            key={value}
            href={value === 'waiting' ? '/reviews' : `/reviews?tab=${value}`}
            aria-current={value === tab ? 'page' : undefined}
            // aria-current paints the open tab - see .btn-tab in globals.css.
            className="btn btn-ghost btn-tab px-4"
          >
            {TAB_LABEL[value]}
          </Link>
        ))}
      </nav>

      {reviews.length === 0 ? (
        <Card>
          <Empty>
            {tab === 'waiting'
              ? 'Nothing waiting. Reviews left on the site arrive here first.'
              : `Nothing ${TAB_LABEL[tab].toLowerCase()}.`}
          </Empty>
        </Card>
      ) : (
        <BulkSelect
          ids={reviews.map((review) => review.id)}
          action={bulkReviews}
          noun="review"
          controls={
            <>
              {tab !== 'published' && <BarButton op="publish">Publish</BarButton>}
              {tab !== 'waiting' && <BarButton op="hide">Hide</BarButton>}
              <BarDivider />
              <BarButton op="delete" danger confirm={{ title: 'Delete the ticked reviews?', message: 'Hiding them keeps the record instead.' }}>
                Delete
              </BarButton>
            </>
          }
        >
          <ul className="space-y-3">
            {reviews.map((review) => (
              <BulkRow key={review.id} id={review.id}>
                <Card>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <BulkTick id={review.id} label={`the ${review.rating}-star review`} />
                    <Stars rating={review.rating} />
                    {review.is_published ? (
                      <Badge>published</Badge>
                    ) : (
                      <Badge tone="warn">not visible</Badge>
                    )}
                    <span className="ml-auto text-xs text-[var(--color-muted)]">
                      {WHEN.format(new Date(review.created_at))}
                    </span>
                  </div>

                  <InboxPlaceLine place={review.place} placeId={review.place_id} />

                  {review.comment && (
                    // Whitespace kept: people write in paragraphs.
                    <p className="mt-2 whitespace-pre-wrap text-sm">{review.comment}</p>
                  )}

                  <p className="mt-2 text-xs text-[var(--color-muted)]">
                    {review.author ? (
                      <>
                        Signed <span className="font-semibold text-[var(--color-ink)]">{review.author}</span>{' '}
                        &mdash; a name they typed, not an identity
                      </>
                    ) : (
                      'Left anonymously'
                    )}
                  </p>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <form action={publish.bind(null, review.id, !review.is_published)}>
                      <ActionButton label={review.is_published ? 'Hide' : 'Publish'} />
                    </form>

                    <form action={remove.bind(null, review.id)} className="ml-auto">
                      <DeleteButton confirm={{ title: 'Delete this review?', message: 'Hiding it keeps the record instead.' }} />
                    </form>
                  </div>
                </Card>
              </BulkRow>
            ))}
          </ul>
        </BulkSelect>
      )}
    </>
  )
}
