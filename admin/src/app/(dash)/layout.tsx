import Link from 'next/link'
import { signOut } from '@/actions/auth'
import { requireSession } from '@/lib/auth'
import { listReviews, listSuggestions } from '@/lib/api'
import { Logo } from '@/components/logo'
import { NavLink } from '@/components/nav-link'
import { ThemeToggle } from '@/components/theme-toggle'
import { PendingButton } from '@/components/form-parts'

/**
 * The auth boundary for every page in this group. A layout runs before the
 * pages inside it, so no authenticated screen can be reached without passing
 * through here - and the actions those screens submit to re-check the session
 * themselves, since a layout guards rendering, not POSTs.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  await requireSession()

  // The unread count, in the nav on every page. A moderation queue that has to
  // be visited to be noticed is a queue that quietly fills up. One request for
  // a dashboard with one operator; if it fails, the badge is simply absent and
  // nothing else on the page is held up for it.
  const [waiting, pendingReviews] = await Promise.all([
    listSuggestions('new')
      .then((rows) => rows.length)
      .catch(() => 0),
    listReviews(false)
      .then((rows) => rows.length)
      .catch(() => 0),
  ])

  return (
    <div className="min-h-dvh">
      {/* First in the tab order, invisible until focused. The header holds
          nine controls - six sections, the theme pair and sign out - and
          every screen would otherwise begin by walking all of them. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[var(--color-accent)] focus:px-5 focus:py-2.5 focus:text-sm focus:font-bold focus:text-[var(--color-on-accent)]"
      >
        Skip to content
      </a>

      <header className="border-b border-[var(--color-line)] bg-[var(--color-canvas)]/90 backdrop-blur-md">
        {/*
          One row from lg. Below that, two fixed rows: the wordmark with the
          theme and sign out, then the six sections as a strip that slides
          sideways. Wrapping freely, the same items broke into three uneven
          rows on a phone - a third of the screen before any content.

          Only the sections ever scroll; sign out stays in the fixed top row,
          because a dashboard that needs sideways scrolling to reach "Sign
          out" is a dashboard with a bug.
        */}
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-2 px-4 pt-3 lg:flex-nowrap lg:py-3">
          <Link
            href="/"
            className="mr-2 flex shrink-0 items-center gap-2 font-bold tracking-tight lg:mr-4"
          >
            <Logo size={30} />
            Place-Map
            <span className="rounded-full bg-[var(--color-danger-soft)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--color-danger)]">
              admin
            </span>
          </Link>

          {/* order-last below lg: its own full-width row under the controls.
              -mx-4/px-4 lets the strip run to the screen edges while its
              first and last tabs still line up with the page. */}
          <nav
            aria-label="Sections"
            className="no-scrollbar order-last -mx-4 mt-2 flex w-[calc(100%+2rem)] gap-1 overflow-x-auto px-4 pb-2 lg:order-none lg:mx-0 lg:mt-0 lg:w-auto lg:overflow-visible lg:px-0 lg:pb-0"
          >
            <NavLink href="/">Home</NavLink>
            <NavLink href="/places">Places</NavLink>
            <NavLink href="/brands">Brands</NavLink>
            <NavLink href="/categories">Categories</NavLink>
            <NavLink href="/amenities">Amenities</NavLink>
            <NavLink href="/reviews">
              Reviews
              {pendingReviews > 0 && (
                <span className="ml-1.5 rounded-full bg-[var(--color-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--color-on-accent)]">
                  {pendingReviews}
                </span>
              )}
            </NavLink>
            <NavLink href="/suggestions">
              Suggestions
              {waiting > 0 && (
                <span className="ml-1.5 rounded-full bg-[var(--color-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--color-on-accent)]">
                  {waiting}
                </span>
              )}
            </NavLink>
            <NavLink href="/searches">Searches</NavLink>
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ThemeToggle labels={{ theme: 'Theme', light: 'Light', dark: 'Dark' }} />
            <form action={signOut}>
              <PendingButton variant="ghost">
                Sign out
              </PendingButton>
            </form>
          </div>
        </div>
      </header>

      {/* tabIndex -1 so the skip link moves focus here, not just the scroll. */}
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-8">
        {children}
      </main>
    </div>
  )
}
