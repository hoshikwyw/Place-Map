import Link from 'next/link'
import { describe, exactTime, groupIds, plainSentence, undoQuestion, when, type ActivityGroup, type Described, type Lookup, type Subject } from '@/lib/activity'
import { undoEntry } from '@/actions/activity'
import { UndoButton } from './undo-button'
import { Badge, Card } from './ui'

/**
 * Entries of the activity log, one per write: what was done, to what, when,
 * and - folded away - each field before and after. A server component: the
 * folding is <details>, so it needs no script.
 */
export function ActivityList({ groups, lookup, now }: { groups: ActivityGroup[]; lookup: Lookup; now: Date }) {
  return (
    <Card flush>
      <ol className="divide-y divide-[var(--color-line)]">
        {groups.map((group) => (
          <Entry key={group.key} group={group} described={describe(group, lookup)} now={now} />
        ))}
      </ol>
    </Card>
  )
}

const TONES: Record<Described['tone'], { className: string; glyph: string }> = {
  add: { className: 'bg-[var(--color-success-soft)] text-[var(--color-success)]', glyph: '+' },
  edit: { className: 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]', glyph: '✎' },
  remove: { className: 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]', glyph: '−' },
}

/** Past this many, a long subject list ends in "and 4 more". */
const SUBJECTS_SHOWN = 6

function Entry({ group, described, now }: { group: ActivityGroup; described: Described; now: Date }) {
  const tone = TONES[described.tone]
  const [head, tail] = described.sentence.split('{}')
  const inline = tail !== undefined && described.subjects.length === 1
  const listed = inline ? [] : described.subjects
  const changes = described.changes

  return (
    <li className="flex gap-3 px-4 py-3.5 sm:px-5">
      <span
        aria-hidden
        className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${tone.className}`}
      >
        {tone.glyph}
      </span>

      <div className="min-w-0 flex-1 text-sm">
        <p className="break-words">
          {inline ? (
            <>
              {head}
              <SubjectLink subject={described.subjects[0]!} />
              {tail}
            </>
          ) : (
            // A sentence that expected one subject but got several ("of {}"
            // across two places) drops the placeholder and lists them below.
            described.sentence.replace(/\s*(of|to|from|about)?\s*\{\}/, '')
          )}
          {described.note && <span className="text-[var(--color-muted)]"> {described.note}</span>}
          {group.isUndo && <span className="text-[var(--color-muted)]"> (undo)</span>}
        </p>

        {listed.length > 0 && (
          <p className="mt-1 break-words text-[var(--color-muted)]">
            {listed.slice(0, SUBJECTS_SHOWN).map((subject, index) => (
              <span key={`${subject.href}|${subject.label}`}>
                {index > 0 && ', '}
                <SubjectLink subject={subject} />
              </span>
            ))}
            {listed.length > SUBJECTS_SHOWN && ` and ${listed.length - SUBJECTS_SHOWN} more`}
          </p>
        )}

        {changes.length > 0 && (
          // Open when short: two lines are quicker read than clicked.
          <details open={changes.length <= 3} className="group mt-1.5">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--color-muted)] hover:text-[var(--color-ink)]">
              {changes.length === 1 ? '1 change' : `${changes.length} changes`}
            </summary>
            <dl className="mt-1.5 space-y-1">
              {changes.map((change, index) => (
                <div key={`${change.label}-${index}`} className="grid gap-x-2 text-xs sm:grid-cols-[9rem_1fr]">
                  <dt className="font-semibold text-[var(--color-muted)]">{change.label}</dt>
                  <dd className="min-w-0 break-words">
                    <span className="text-[var(--color-muted)] line-through">{change.from}</span>
                    <span aria-label="changed to" className="mx-1.5 text-[var(--color-muted)]">
                      →
                    </span>
                    <span className="font-semibold">{change.to}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        )}

        {described.had.length > 0 && (
          // Folded: a deleted place's every field is a lot to scroll past,
          // and only wanted when putting it back.
          <details className="mt-1.5">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--color-muted)] hover:text-[var(--color-ink)]">
              What it had
            </summary>
            <dl className="mt-1.5 space-y-1">
              {described.had.map((field, index) => (
                <div key={`${field.label}-${index}`} className="grid gap-x-2 text-xs sm:grid-cols-[9rem_1fr]">
                  <dt className="font-semibold text-[var(--color-muted)]">{field.label}</dt>
                  <dd className="min-w-0 select-all break-words">{field.value}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <time
          dateTime={group.at}
          title={exactTime(group.at)}
          className="mt-1 text-xs whitespace-nowrap text-[var(--color-muted)]"
        >
          {when(group.at, now)}
        </time>
        {group.undone ? (
          <Badge>undone</Badge>
        ) : (
          // Undoing an undo puts the change back: say so.
          <UndoButton
            action={undoEntry.bind(null, groupIds(group), plainSentence(described), group.isUndo)}
            confirm={undoQuestion(group, described)}
            label={`${group.isUndo ? 'Redo' : 'Undo'}: ${plainSentence(described)}`}
            redo={group.isUndo}
          />
        )}
      </div>
    </li>
  )
}

function SubjectLink({ subject }: { subject: Subject }) {
  if (!subject.href) return <span className="font-semibold">{subject.label}</span>
  return (
    <Link href={subject.href} className="font-semibold text-[var(--color-ink)] hover:text-[var(--color-accent)] hover:underline">
      {subject.label}
    </Link>
  )
}
