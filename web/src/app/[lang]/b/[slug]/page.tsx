import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { branchTitle, type Brand } from '@place-map/shared'
import { BrowseResults } from '@/components/browse-results'
import { PlaceLinks } from '@/components/place-links'
import { PlaceMap } from '@/components/place-map'
import { NotFoundError, getAmenities, getBrand } from '@/lib/api'
import { config } from '@/lib/config'
import { isLocale, t, type Locale } from '@/lib/i18n'
import { requireLocale } from '@/lib/params'
import { alternates } from '@/lib/seo'

export const revalidate = 300

type Params = Promise<{ lang: string; slug: string }>

async function load(lang: Locale, slug: string): Promise<Brand> {
  try {
    return await getBrand(lang, slug)
  } catch (error) {
    if (error instanceof NotFoundError) notFound()
    throw error
  }
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang, slug } = await params
  if (!isLocale(lang)) return {}
  const brand = await load(lang, slug)
  const text = t(lang)

  return {
    title: brand.name,
    description: brand.description ?? `${brand.name} · ${text.branches.locations(brand.branch_count)}`,
    alternates: alternates(lang, `/b/${slug}`),
    openGraph: {
      title: brand.name,
      images: brand.logo ? [{ url: brand.logo }] : undefined,
    },
  }
}

/**
 * schema.org: the brand as an Organization, with each branch as a
 * subOrganization pointing at its own page - the other half of the
 * parentOrganization every branch page already declares.
 */
function StructuredData({ brand, lang }: { brand: Brand; lang: Locale }) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: brand.name,
    url: `${config.siteUrl}/${lang}/b/${brand.slug}`,
    description: brand.description ?? undefined,
    logo: brand.logo ?? undefined,
    sameAs: [brand.website, ...brand.links.map((link) => link.url)].filter(Boolean),
    subOrganization: brand.branches.map((branch) => ({
      '@type': 'LocalBusiness',
      name: branchTitle(branch),
      url: `${config.siteUrl}/${lang}/p/${branch.slug}`,
      address: branch.address ?? undefined,
    })),
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  )
}

/**
 * A brand: the business behind several places, and every one of its live
 * branches - on a map, and as cards that can be sorted by distance or
 * narrowed to the ones open now. The question this page answers is "which
 * one should I go to", so the branch list is the page, not an appendix to it.
 */
export default async function BrandPage({ params }: { params: Params }) {
  const { lang: rawLang, slug } = await params
  const lang = requireLocale(rawLang)
  const text = t(lang)

  const [brand, catalog] = await Promise.all([
    load(lang, slug),
    // Decoration for the filter chips; losing it costs the chips, not the page.
    getAmenities(lang).catch(() => []),
  ])

  const pins = brand.branches.flatMap((branch) =>
    branch.location
      ? [
          {
            id: branch.id,
            // Every pin has the same brand; the branch is what tells them apart.
            name: branch.branch ?? branch.name,
            ...branch.location,
            href: `/${lang}/p/${branch.slug}`,
          },
        ]
      : [],
  )

  return (
    <article>
      <StructuredData brand={brand} lang={lang} />

      <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-start">
        {brand.logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={brand.logo}
            alt=""
            className="size-20 shrink-0 rounded-[var(--brand-radius-lg)] border border-[var(--color-line)] bg-[var(--color-surface)] object-cover shadow-[var(--shadow-sm)]"
          />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="font-display break-words text-[2rem] leading-tight sm:text-5xl">{brand.name}</h1>
          <p className="mt-2 font-semibold text-[var(--color-accent)]">
            {text.branches.locations(brand.branch_count)}
          </p>
          {brand.description && (
            <p className="mt-4 max-w-2xl whitespace-pre-line break-words leading-relaxed text-[var(--color-muted)]">
              {brand.description}
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-start gap-6">
            {brand.website && (
              <a
                href={brand.website}
                target="_blank"
                rel="noopener nofollow"
                className="btn btn-secondary"
              >
                {brand.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}
              </a>
            )}
            <PlaceLinks links={brand.links} label={text.links} />
          </div>
        </div>
      </header>

      {pins.length > 0 && <PlaceMap pins={pins} className="mb-8 h-64 sm:h-80" />}

      <h2 className="section-title">{text.branches.all}</h2>
      <BrowseResults
        places={brand.branches}
        catalog={catalog}
        locale={lang}
        timeZone={config.timeZone}
        total={brand.branches.length}
        showCategory
      />
    </article>
  )
}
