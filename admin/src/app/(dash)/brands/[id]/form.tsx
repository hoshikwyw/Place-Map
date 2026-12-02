'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { createBrand, deleteBrand, removeBrandLogo, updateBrand, uploadBrandLogo } from '@/actions/brands'
import type { BrandRow, PlaceRow } from '@/lib/api'
import { keepTyped } from '@/lib/keep-typed'
import { DeleteButton, LocalizedField, SubmitButton } from '@/components/form-parts'
import { IconUpload } from '@/components/icon-upload'
import { LinksField } from '@/components/links-field'
import { BackLink, Badge, Card, Checkbox, ErrorBanner, Field, FormSection, Input, PageHeader } from '@/components/ui'

export function BrandForm({
  locales,
  brand,
  branches = [],
  imagekitEndpoint,
}: {
  locales: string[]
  brand?: BrandRow
  /** The places pointing at this brand, hidden ones included. */
  branches?: PlaceRow[]
  /** Null until ImageKit is configured - logo upload is then switched off. */
  imagekitEndpoint?: string | null
}) {
  const editing = brand !== undefined
  const primary = locales[0] ?? 'en'

  const [state, action] = useActionState(editing ? updateBrand.bind(null, brand.id) : createBrand, {})
  // Its own state: a refused delete ("still has branches") is a message for
  // the danger zone, not for the edit form above it.
  const [deleteState, deleteAction] = useActionState(deleteBrand.bind(null, brand?.id ?? 0), {})

  return (
    <>
      <PageHeader
        title={editing ? (brand.name[primary] ?? brand.slug) : 'New brand'}
        action={<BackLink href="/brands">All brands</BackLink>}
      />

      <Card>
        <form {...keepTyped(action)} className="space-y-6">
          <FormSection
            title="Shared by every branch"
            hint="A branch shows these wherever it has none of its own - fill them in once here."
          >
            <LocalizedField name="name" label="Name" locales={locales} values={brand?.name} required />

            <Field label="Slug" hint="Lowercase with hyphens.">
              <Input name="slug" defaultValue={brand?.slug ?? ''} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
            </Field>

            <LocalizedField
              name="description"
              label="Description"
              locales={locales}
              values={brand?.description}
              multiline
            />

            <Field label="Website">
              <Input name="website" type="url" defaultValue={brand?.website ?? ''} placeholder="https://…" />
            </Field>

            <LinksField links={brand?.links} />
          </FormSection>

          {/* Saving the form must not drop a logo uploaded below it. */}
          <input type="hidden" name="logo" value={brand?.logo ?? ''} />

          <Checkbox
            name="is_active"
            label="Visible to the public"
            defaultChecked={brand?.is_active ?? true}
          />
          <p className="-mt-4 text-xs text-[var(--color-muted)]">
            Hiding a brand takes its name and shared details off every branch. The branches stay listed
            as ordinary places.
          </p>

          <ErrorBanner message={state.error} />

          <div className="flex items-center gap-3">
            <SubmitButton>{editing ? 'Save' : 'Create'}</SubmitButton>
          </div>
        </form>
      </Card>

      {editing && (
        <Card className="mt-5">
          <IconUpload
            id={brand.id}
            slug={brand.slug}
            icon={null}
            iconImage={brand.logo}
            endpoint={imagekitEndpoint ?? null}
            upload={uploadBrandLogo}
            remove={removeBrandLogo}
            fallbackEmoji="🏷️"
            title="Logo"
            description={{
              withImage: 'Shown beside the brand name on every branch.',
              withoutImage: 'Optional. A square image works best.',
            }}
          />
        </Card>
      )}

      {editing && (
        <Card className="mt-5">
          <h2 className="mb-1 text-base font-bold">Branches</h2>
          <p className="mb-3 text-sm text-[var(--color-muted)]">
            To add one, open a place and choose this brand - or use &ldquo;Add another branch&rdquo; on an
            existing branch to copy its shared details.
          </p>

          {branches.length === 0 ? (
            <p className="text-sm text-[var(--color-muted)]">No places point at this brand yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {branches.map((place) => (
                <li key={place.id}>
                  <Link
                    href={`/places/${place.id}`}
                    className="flex items-center gap-3 py-2.5 text-sm hover:text-[var(--color-accent)]"
                  >
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {place.branch?.[primary] ?? Object.values(place.branch ?? {})[0] ?? (
                        <span className="text-[var(--color-muted)]">no branch name</span>
                      )}
                    </span>
                    <span className="truncate text-xs text-[var(--color-muted)]">{place.address}</span>
                    {!place.is_active && <Badge tone="warn">hidden</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {editing && (
        // The danger zone: last on the page, and tinted so it reads as one.
        <Card className="mt-5 border-[var(--color-danger)]/30">
          <h2 className="mb-1 text-base font-bold text-[var(--color-danger)]">Delete this brand</h2>
          <p className="mb-3 text-sm text-[var(--color-muted)]">
            Refused while any place still points at it - unlink or move those first. Hiding it instead
            keeps everything and takes it off the site immediately.
          </p>
          <form action={deleteAction} className="space-y-3">
            <DeleteButton
              confirm={{ title: `Delete the brand '${brand.slug}'?`, message: 'You can bring it back from Activity with Undo.' }}
            />
            <ErrorBanner message={deleteState.error} />
          </form>
        </Card>
      )}
    </>
  )
}
