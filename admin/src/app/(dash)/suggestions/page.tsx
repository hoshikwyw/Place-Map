import Link from 'next/link'
import { SUGGESTION_STATUSES, type SuggestionStatus } from '@place-map/shared'
import { bulkSuggestions, mark, remove } from '@/actions/suggestions'
import { listSuggestions } from '@/lib/api'
import { BarButton, BarDivider, BulkRow, BulkSelect, BulkTick } from '@/components/bulk-select'
import { InboxPlaceLine } from '@/components/inbox-place'
import { Badge, Card, Empty, PageHeader } from '@/components/ui'
import { DeleteButton } from '@/components/form-parts'
import { ActionButton } from './action-button'

export const dynamic = 'force-dynamic'

/** Tabs. 'all' is not a status, so it is not in the shared list. */
const TABS = [...SUGGESTION_STATUSES, 'all'] as const
type Tab = (typeof TABS)[number]

const TAB_LABEL: Record<Tab, string> = {
  new: 'Unread',
  done: 'Acted on',
  ignored: 'Ignored',
  all: 'Everything',
}

const KIND_LABEL = { new_place: 'Missing place', correction: 'Correction' } as const

/** Date and time, because two reports an hour apart are often the same person. */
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

export default async function SuggestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const { status } = await searchParams
  const tab: Tab = isTab(status) ? status : 'new'

  // A correction that says "the hours are wrong" is unreadable without knowing
  // which place it is about, so each row arrives with its place (the list joins it).
  const suggestions = await listSuggestions(tab === 'all' ? undefined : tab)

  return (
    <>
      <PageHeader title="Suggestions" />

      <p className="mb-4 text-sm text-[var(--color-muted)]">
        What visitors sent from the site. Nobody else ever sees these. Acting on one means editing
        the place yourself &mdash; there is no button here that changes the directory.
      </p>

      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map((value) => (
          <Link
            key={value}
            href={value === 'new' ? '/suggestions' : `/suggestions?status=${value}`}
            aria-current={value === tab ? 'page' : undefined}
            // aria-current paints the open tab - see .btn-tab in globals.css.
            className="btn btn-ghost btn-tab px-4"
          >
            {TAB_LABEL[value]}
          </Link>
        ))}
      </nav>

      {suggestions.length === 0 ? (
        <Card>
          <Empty>
            {tab === 'new'
              ? 'Nothing waiting. Anything sent from the site arrives here.'
              : `Nothing ${TAB_LABEL[tab].toLowerCase()}.`}
          </Empty>
        </Card>
      ) : (
        <BulkSelect
          ids={suggestions.map((suggestion) => suggestion.id)}
          action={bulkSuggestions}
          noun="suggestion"
          controls={
            <>
              {tab !== 'done' && <BarButton op="done">Acted on</BarButton>}
              {tab !== 'ignored' && <BarButton op="ignored">Ignore</BarButton>}
              {tab !== 'new' && <BarButton op="new">Unread</BarButton>}
              <BarDivider />
              <BarButton op="delete" danger confirm={{ title: 'Delete the ticked suggestions?', message: 'Ignoring them keeps the record instead.' }}>
                Delete
              </BarButton>
            </>
          }
        >
          <ul className="space-y-3">
            {suggestions.map((suggestion) => {
              return (
                <BulkRow key={suggestion.id} id={suggestion.id}>
                  <Card>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <BulkTick id={suggestion.id} label={`suggestion ${suggestion.id}`} />
                      <Badge>{KIND_LABEL[suggestion.kind]}</Badge>
                      {suggestion.status !== 'new' && <Badge>{TAB_LABEL[suggestion.status]}</Badge>}
                      {suggestion.lang && <Badge>{suggestion.lang}</Badge>}
                      <span className="ml-auto text-xs text-[var(--color-muted)]">
                        {WHEN.format(new Date(suggestion.created_at))}
                      </span>
                    </div>

                    {suggestion.name && <h2 className="text-lg font-bold">{suggestion.name}</h2>}

                    {suggestion.kind === 'correction' && (
                      <InboxPlaceLine place={suggestion.place} placeId={suggestion.place_id} />
                    )}

                    {/* Whitespace kept: people type addresses across lines. */}
                    <p className="mt-2 whitespace-pre-wrap text-sm">{suggestion.note}</p>

                    {suggestion.contact && (
                      <p className="mt-2 text-sm text-[var(--color-muted)]">
                        Reply to <span className="font-semibold text-[var(--color-ink)]">{suggestion.contact}</span>
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {/* The missing place, started for you: its name typed in
                          already. "Another branch of" is in the note above. */}
                      {suggestion.kind === 'new_place' && suggestion.name && (
                        <Link
                          href={`/places/new?name=${encodeURIComponent(suggestion.name)}`}
                          className="btn btn-primary h-10 px-4 text-sm"
                        >
                          Add this place
                        </Link>
                      )}
                      {(['done', 'ignored', 'new'] as SuggestionStatus[])
                        .filter((next) => next !== suggestion.status)
                        .map((next) => (
                          <form key={next} action={mark.bind(null, suggestion.id, next)}>
                            <ActionButton
                              label={
                                next === 'done' ? 'Acted on' : next === 'ignored' ? 'Ignore' : 'Reopen'
                              }
                            />
                          </form>
                        ))}

                      <form action={remove.bind(null, suggestion.id)} className="ml-auto">
                        <DeleteButton confirm={{ title: 'Delete this suggestion?', message: 'Ignoring it keeps the record instead.' }} />
                      </form>
                    </div>
                  </Card>
                </BulkRow>
              )
            })}
          </ul>
        </BulkSelect>
      )}
    </>
  )
}
