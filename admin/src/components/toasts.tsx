'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { Toaster, toast } from '@yusufceng1z/ding-react'
import { FLASH_COOKIE, parseFlash } from '@/lib/flash-cookie'

/**
 * The toaster for every dashboard action, top centre (Ding:
 * https://ding.yusufcengiz.dev/).
 *
 * Actions do not call `toast` - they run on the server. They leave a flash
 * cookie (lib/flash.ts), and this picks it up. It looks on mount, for a full
 * page load, and then a few times a second. A server action has no client-side
 * "done" event to hang this on, and reading document.cookie is cheap.
 */
export function Toasts() {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => 'system' as const)

  useEffect(() => {
    // Ding's own chime - a short tone per type, made with Web Audio, so there
    // is no sound file to load. Every toast here follows a click, which is
    // what browsers ask for before a page may play sound.
    toast.configure({ sound: true, volume: 0.5 })
  }, [])

  useEffect(() => {
    const show = () => {
      const raw = readCookie(FLASH_COOKIE)
      if (raw === null) return
      // Cleared first, so a second tab polling the same cookie cannot show it twice.
      document.cookie = `${FLASH_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`
      const flash = parseFlash(raw)
      if (!flash) return
      // A success means whatever went wrong before has been dealt with, so an
      // old error ("Wrong password") does not linger over the page it led to.
      if (flash.type === 'success') toast.dismiss()
      toast[flash.type](flash.title, {
        ...(flash.description ? { description: flash.description } : {}),
        // Ding holds errors until closed; the form already shows the error
        // in place, so the toast can go.
        duration: flash.type === 'error' ? 7000 : 4000,
      })
    }

    show()
    const timer = window.setInterval(show, 250)
    return () => window.clearInterval(timer)
  }, [])

  return <Toaster position="top-center" theme={theme} />
}

function readCookie(name: string): string | null {
  const prefix = `${name}=`
  const entry = document.cookie.split('; ').find((part) => part.startsWith(prefix))
  if (!entry) return null
  try {
    return decodeURIComponent(entry.slice(prefix.length))
  } catch {
    return null
  }
}

/** The dashboard's own light/dark choice (theme-toggle.tsx), or the device's. */
function readTheme(): 'light' | 'dark' | 'system' {
  const chosen = document.documentElement.dataset.theme
  return chosen === 'light' || chosen === 'dark' ? chosen : 'system'
}

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}
