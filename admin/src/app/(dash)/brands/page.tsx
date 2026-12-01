import Link from 'next/link'
import { makeBrandFromGroup } from '@/actions/brands'
import { listAllPlaces, listBrands } from '@/lib/api'
import { findBranchGroups } from '@/lib/branch-groups'
import { ConfirmButton } from '@/components/form-parts'
import { imageUrl } from '@/lib/image-url'
import { LOCALES } from '@/lib/form'
import { CardGrid, RecordCard } from '@/components/record-card'
import { Badge, Card, Empty, PageHeader } from '@/components/ui'

export const dynamic = 'force-dynamic'

/**
 * Businesses with more than one location. A brand holds what every branch
 * shares; each branch is an ordinary place that points at it.
 */
export default async function BrandsPage() {
  const [brands, places] = await Promise.all([listBrands(), listAllPlaces()])
  const primary = LOCALES[0] ?? 'en'
  const groups = findBranchGroups(places)
  const label = (name: Record<string, string>) => name[primary] ?? Object.values(name)[0] ?? ''

  return (
    <>
      <PageHeader
        title="Brands"
        action={
          <Link href="/brands/new" className="btn btn-primary">
            New brand
          </Link>
        }
      />

      {/* Places entered before brands existed, one per branch. A suggestion:
          nothing changes until somebody presses the button. */}
      {groups.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-1 text-base font-bold">Places that look like branches of one business</h2>
          <p className="mb-4 text-sm text-[var(--color-muted)]">
            Same name, or one name followed by more words. Making a brand links them, and a name like
            &ldquo;Shwe Ba Sanchaung&rdquo; becomes &ldquo;Shwe Ba&rdquo; with the branch name
            &ldquo;Sanchaung&rdquo;. You can edit everything afterwards.
          </p>
          <ul className="divide-y divide-[var(--color-line)]">
            {groups.map((group) => (
              <li key={group.places.map((place) => place.id).join('-')} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{label(group.name)}</p>
                  <p className="truncate text-xs text-[var(--color-muted)]">
                    {group.places.map((place) => `${label(place.name)}${place.address ? ` (${place.address})` : ''}`).join(' · ')}
                  </p>
                </div>
                <form action={makeBrandFromGroup.bind(null, group.places.map((place) => place.id))}>
                  <ConfirmButton
                    confirm={`Make "${label(group.name)}" a brand and link these ${group.places.length} places to it?`}
                  >
                    Make a brand
                  </ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {brands.length === 0 ? (
        <Card>
          <Empty>
            No brands yet. Make one when a business has more than one location, then point each of
            its places at it from the place editor.
          </Empty>
        </Card>
      ) : (
        <CardGrid>
          {brands.map((brand) => (
            <li key={brand.id}>
              <RecordCard
                href={`/brands/${brand.id}`}
                icon="🏷️"
                imageUrl={imageUrl(brand.logo)}
                title={brand.name[primary] ?? Object.values(brand.name)[0] ?? brand.slug}
                detail={brand.slug}
                trailing={brand.branch_count === 1 ? '1 branch' : `${brand.branch_count} branches`}
                badges={
                  <>
                    {LOCALES.filter((locale) => !brand.name[locale]).map((locale) => (
                      <Badge key={locale} tone="warn">
                        no {locale}
                      </Badge>
                    ))}
                    {/* A brand of one is not yet a brand - worth noticing. */}
                    {brand.branch_count < 2 && <Badge>{brand.branch_count === 0 ? 'no branches' : 'one branch'}</Badge>}
                    {!brand.is_active && <Badge tone="warn">hidden</Badge>}
                  </>
                }
              />
            </li>
          ))}
        </CardGrid>
      )}
    </>
  )
}
