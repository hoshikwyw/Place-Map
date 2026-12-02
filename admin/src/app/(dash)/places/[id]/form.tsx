'use client'

import Link from 'next/link'
import { useActionState, type ReactNode } from 'react'
import { STALE_DAYS } from '@place-map/shared'
import { createPlace, deletePlace, markChecked, updatePlace } from '@/actions/places'
import { exactTime, when } from '@/lib/activity'
import type { AmenityRow, BrandRow, CategoryRow, PlaceRow } from '@/lib/api'
import { keepTyped } from '@/lib/keep-typed'
import { CoordinateFields, DeleteButton, LocalizedField, PendingButton, SubmitButton } from '@/components/form-parts'
import { OpeningHoursField } from '@/components/hours-field'
import { LinksField } from '@/components/links-field'
import { AmenitiesField } from '@/components/amenities-field'
import { ClosureField } from '@/components/closure-field'
import { DuplicateCheck } from '@/components/duplicate-check'
import { PriceField } from '@/components/price-field'
import { Select } from '@/components/select'
import { BackLink, Card, Checkbox, ErrorBanner, Field, FormSection, Input, PageHeader } from '@/components/ui'

export function PlaceForm({
  locales,
  categories,
  amenities,
  brands,
  place,
  template,
  suggestedName,
  media,
}: {
  locales: string[]
  categories: CategoryRow[]
  /** The amenity catalog the tick boxes are built from. */
  amenities: AmenityRow[]
  /** Every brand, for the picker - hidden ones too, so a branch keeps its own. */
  brands: BrandRow[]
  /** The place being edited. */
  place?: PlaceRow
  /**
   * A new place's starting values - "Add another branch" copies the shared
   * details of an existing one. Ignored when editing.
   */
  template?: PlaceRow
  /**
   * A new place's name as a visitor suggested it ("Add this place" in the
   * suggestions inbox), put in the first language's box. Ignored when editing
   * or copying a branch.
   */
  suggestedName?: string
  /**
   * The photos, passed in by the page so they render above the delete card:
   * the destructive action comes last on the page, after everything that is
   * merely edited. It used to sit between the form and the photos.
   */
  media?: ReactNode
}) {
  const editing = place !== undefined
  const primary = locales[0] ?? 'en'
  const values = place ?? template

  const [state, action] = useActionState(
    editing ? updatePlace.bind(null, place.id) : createPlace,
    {},
  )

  return (
    <>
      <PageHeader
        title={editing ? (place.name[primary] ?? place.slug) : template ? 'New branch' : 'New place'}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {editing && (
              // A new place starting from this one's shared details. Offered on
              // every place, not only branches: the first time a business
              // opens a second location is exactly when this is wanted.
              <Link href={`/places/new?from=${place.id}`} className="btn btn-secondary">
                Add another branch
              </Link>
            )}
            <BackLink href="/places">All places</BackLink>
          </div>
        }
      />

      {editing && place.checked_at && <Checked id={place.id} at={place.checked_at} />}

      {/* A plain surface, not <Card>: Card clips its overflow, and a clipped
          box stops the save bar below from sticking to the screen. */}
      <div className="surface">
        <form {...keepTyped(action)} className="space-y-6 p-6">
          <FormSection title="Basics">
            <LocalizedField
              name="name"
              label="Name"
              locales={locales}
              values={values?.name ?? (suggestedName ? { [primary]: suggestedName } : undefined)}
              required
            />

            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <Select
                  name="category_id"
                  aria-label="Category"
                  defaultValue={values?.category_id ? String(values.category_id) : ''}
                  placeholder="Choose…"
                  options={categories.map((category) => ({
                    value: String(category.id),
                    label: category.name[primary] ?? category.slug,
                  }))}
                />
              </Field>

              <Field label="Slug" hint="Lowercase with hyphens">
                <Input name="slug" defaultValue={values?.slug ?? ''} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
              </Field>
            </div>

            <LocalizedField
              name="description"
              label="Description"
              locales={locales}
              values={values?.description}
              multiline
            />
          </FormSection>

          <FormSection
            title="Brand"
            hint="For a business with more than one location. A branch shows the brand's description, website and links wherever it has none of its own."
          >
            <Field label="Brand">
              <Select
                name="brand_id"
                aria-label="Brand"
                defaultValue={values?.brand_id ? String(values.brand_id) : ''}
                placeholder="None - an independent place"
                options={brands.map((brand) => ({
                  value: String(brand.id),
                  label: (brand.name[primary] ?? brand.slug) + (brand.is_active ? '' : ' (hidden)'),
                }))}
              />
            </Field>

            <LocalizedField
              name="branch"
              label="Branch name"
              locales={locales}
              values={values?.branch}
            />
            <p className="-mt-2 text-xs text-[var(--color-muted)]">
              Which location this is - &ldquo;Junction City&rdquo;, &ldquo;Sanchaung&rdquo;. Shown after the name:
              Shwe Ba · Junction City.
            </p>
          </FormSection>

          <FormSection title="Location" hint="Paste a map link to fill the coordinates.">
            <Field label="Address">
              <Input name="address" defaultValue={values?.address ?? ''} />
            </Field>

            <CoordinateFields lat={values?.lat} lng={values?.lng} />
          </FormSection>

          <FormSection title="Contact">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Phone">
                <Input name="phone" defaultValue={values?.phone ?? ''} placeholder="+959123456789" />
              </Field>
              <Field label="Website">
                <Input
                  name="website"
                  type="url"
                  defaultValue={values?.website ?? ''}
                  placeholder="https://…"
                />
              </Field>
            </div>

            <LinksField links={values?.links} />
          </FormSection>

          <FormSection title="Price and rating">
            <PriceField
              level={values?.price_level}
              min={values?.price_min}
              max={values?.price_max}
            />

            <div className="grid grid-cols-2 gap-3">
              <Field label="Rating" hint="0-5, one decimal. Blank means unrated.">
                <Input name="rating" type="number" min={0} max={5} step="0.1" defaultValue={values?.rating ?? ''} />
              </Field>
              <Field label="Ratings counted" hint="Shown beside the rating, as (128)">
                <Input name="rating_count" type="number" min={0} step="1" defaultValue={values?.rating_count ?? 0} />
              </Field>
            </div>
          </FormSection>

          <FormSection title="Amenities and hours">
            <AmenitiesField catalog={amenities} amenities={values?.amenities} locale={locales[0] ?? 'en'} />

            <OpeningHoursField hours={values?.opening_hours} />
          </FormSection>

          <FormSection
            title="Closed for now"
            hint="For a holiday or a renovation. It stays listed, and the site, the app and the bot say it is closed."
          >
            <ClosureField locales={locales} closure={values?.closure} />
          </FormSection>

          <FormSection title="Visibility">
            <div className="flex items-end gap-6">
              <Field label="Sort order" hint="Lower comes first">
                <Input name="sort_order" type="number" defaultValue={values?.sort_order ?? 0} />
              </Field>
              <Checkbox
                name="is_active"
                label="Visible to the public"
                defaultChecked={values?.is_active ?? true}
              />
            </div>
          </FormSection>

          {/*
            Pinned to the bottom of the screen while the form is in view: the
            form is some 2,700px tall, and Save sat at the very end of it, so
            fixing a typo in the name meant scrolling the whole page to save
            it. The error shows here too, beside the button that caused it.
          */}
          <div className="sticky bottom-0 z-10 -mx-6 -mb-6 flex flex-wrap items-center justify-end gap-3 rounded-b-[var(--brand-radius-lg)] border-t border-[var(--color-line)] bg-[var(--color-surface)]/90 px-6 py-4 backdrop-blur-md">
            <div className="mr-auto min-w-0">
              <ErrorBanner message={state.error} />
              <DuplicateCheck exclude={editing ? place.id : null} primary={primary} />
            </div>
            <SubmitButton>{editing ? 'Save' : 'Create'}</SubmitButton>
          </div>
        </form>
      </div>

      {media}

      {editing && (
        // The danger zone: last on the page, and tinted so it reads as one.
        <Card className="mt-5 border-[var(--color-danger)]/30">
          <h2 className="mb-1 text-base font-bold text-[var(--color-danger)]">Delete this place</h2>
          <p className="mb-3 text-sm text-[var(--color-muted)]">
            Removes the place and its image records. The image files stay on the CDN. Unchecking
            &ldquo;visible&rdquo; hides it from the bot and the site without losing anything.
          </p>
          <form action={deletePlace.bind(null, place.id)}>
            <DeleteButton
              confirm={{
                title: `Delete '${place.name[primary] ?? place.slug}'?`,
                message: 'Its photos and reviews go with it. You can bring it all back from Activity with Undo.',
                confirmLabel: 'Delete place',
              }}
            />
          </form>
        </Card>
      )}
    </>
  )
}

/**
 * When an editor last confirmed this place, and "Still correct" for when they
 * have looked again and nothing needed changing. Saving the form counts as
 * checking too. Overdue past STALE_DAYS, which is when it joins "To check".
 */
function Checked({ id, at }: { id: number; at: string }) {
  const overdue = Date.now() - new Date(at).getTime() > STALE_DAYS * 86_400_000
  return (
    <div
      className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-2.5 text-sm ${
        overdue
          ? 'border-[var(--color-accent)]/40 bg-[var(--color-tint-soft)]'
          : 'border-[var(--color-line)] bg-[var(--color-surface)]'
      }`}
    >
      <p className="min-w-0 flex-1">
        <span className={overdue ? 'font-bold text-[var(--color-accent)]' : 'text-[var(--color-muted)]'}>
          {overdue ? 'Due a check: ' : ''}last checked{' '}
          <time dateTime={at} title={exactTime(at)} suppressHydrationWarning>
            {when(at)}
          </time>
        </span>
        <span className="hidden text-[var(--color-muted)] sm:inline"> · saving counts too</span>
      </p>
      <form action={markChecked.bind(null, id)}>
        <PendingButton variant="ghost" className="h-8 px-3 text-sm" title="Nothing to change: mark it checked today">
          Still correct
        </PendingButton>
      </form>
    </div>
  )
}
