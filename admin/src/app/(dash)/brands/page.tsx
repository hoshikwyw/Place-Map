import Link from 'next/link'
import { listBrands } from '@/lib/api'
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
  const brands = await listBrands()
  const primary = LOCALES[0] ?? 'en'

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
