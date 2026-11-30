import { notFound } from 'next/navigation'
import { listBrands, listPlaces } from '@/lib/api'
import { env } from '@/lib/env'
import { LOCALES } from '@/lib/form'
import { BrandForm } from './form'

export const dynamic = 'force-dynamic'

/** One route for create and edit, like categories: `/brands/new` is the empty form. */
export default async function BrandPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  if (id === 'new') {
    return <BrandForm locales={LOCALES} />
  }

  const numericId = Number(id)
  if (!Number.isInteger(numericId)) notFound()

  const [brands, branches] = await Promise.all([
    listBrands(),
    // A brand with more than a page of branches is not something this
    // directory will have; 100 is the admin list's page size.
    listPlaces({ brandId: numericId, limit: 100 }),
  ])
  const brand = brands.find((entry) => entry.id === numericId)
  if (!brand) notFound()

  return (
    <BrandForm
      locales={LOCALES}
      brand={brand}
      branches={branches.data}
      imagekitEndpoint={env.imagekit?.endpoint ?? null}
    />
  )
}
