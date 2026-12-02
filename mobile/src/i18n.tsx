import AsyncStorage from '@react-native-async-storage/async-storage'
import { getLocales } from 'expo-localization'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { Weekday } from '@place-map/shared'

/**
 * Same locales and wording as the web app (web/src/lib/i18n.ts). Place data is
 * translated in the database and arrives already in the chosen language; these
 * are the words the app supplies itself.
 */

export const LOCALES = ['en', 'my'] as const
export type Locale = (typeof LOCALES)[number]
const DEFAULT_LOCALE: Locale = 'en'

const isLocale = (value: string | null | undefined): value is Locale =>
  !!value && (LOCALES as readonly string[]).includes(value)

const en = {
  appName: 'Place-Map',
  tagline: 'Cafes, restaurants, parks and more - with hours, photos and directions.',
  switchTo: 'မြန်မာ',
  categories: 'Categories',
  search: 'Search',
  searchPlaceholder: 'Search places…',
  noResults: (q: string) => `Nothing found for “${q}”.`,
  queryTooShort: 'Type at least 2 characters.',
  places: (n: number) => (n === 1 ? '1 place' : `${n} places`),
  emptyCategory: 'Nothing here yet.',
  ratingLabel: (value: string, count: number) =>
    count > 0 ? `Rated ${value} out of 5, from ${count} ratings` : `Rated ${value} out of 5`,
  openNow: 'Open now',
  closesAt: (time: string) => `Closes ${time}`,
  closedNow: 'Closed now',
  closedForNow: 'Temporarily closed',
  reopens: (day: string) => `Reopens ${day}`,
  hours: 'Opening hours',
  closed: 'Closed',
  // Price. The same words as the website and the bot, so one place does not
  // cost one thing in the browser and another here.
  price: 'Price',
  priceLevels: ['Inexpensive', 'Moderate', 'Expensive'] as readonly string[],
  perPerson: 'per person',
  money: (amount: number) => `${amount.toLocaleString('en-US')} Ks`,
  priceFrom: (amount: string) => `From ${amount}`,
  priceUpTo: (amount: string) => `Up to ${amount}`,

  amenities: 'What this place has',
  address: 'Address',
  call: 'Call',
  website: 'Website',
  links: 'Find them on',
  directions: 'Directions',
  notFoundTitle: 'Not found',
  notFoundBody: 'This place is no longer listed.',
  errorTitle: 'Something went wrong',
  errorBody: 'This could not be loaded. Check your connection and try again.',
  tryAgain: 'Try again',
  staleNotice: 'Showing saved data - could not refresh.',
  days: { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' },
  // Branches: the same business at more than one location. The same words as
  // the website.
  otherBranches: 'Other branches',
  oneOf: (brand: string, n: number) => `One of ${n} ${brand} locations`,
  moreBranches: (n: number) => `+${n} more ${n === 1 ? 'branch' : 'branches'}`,
  locations: (n: number) => (n === 1 ? '1 location' : `${n} locations`),
  seeAllBranches: (brand: string) => `See every ${brand} location`,
}

type Dictionary = typeof en

const my: Dictionary = {
  appName: 'Place-Map',
  tagline: 'ကော်ဖီဆိုင်၊ စားသောက်ဆိုင်၊ ပန်းခြံနှင့် အခြားနေရာများ - ဖွင့်ချိန်၊ ဓာတ်ပုံနှင့် လမ်းညွှန်တို့နှင့်အတူ။',
  switchTo: 'English',
  categories: 'အမျိုးအစားများ',
  search: 'ရှာဖွေရန်',
  searchPlaceholder: 'နေရာများ ရှာဖွေပါ…',
  noResults: (q: string) => `“${q}” အတွက် ဘာမှ မတွေ့ပါ။`,
  queryTooShort: 'အနည်းဆုံး စာလုံး ၂ လုံး ရိုက်ထည့်ပါ။',
  places: (n: number) => `နေရာ ${n} ခု`,
  emptyCategory: 'ဒီမှာ ဘာမှ မရှိသေးပါ။',
  ratingLabel: (value: string, count: number) =>
    count > 0 ? `၅ မှတ်တွင် ${value} မှတ်၊ အဆင့်သတ်မှတ်ချက် ${count} ခုမှ` : `၅ မှတ်တွင် ${value} မှတ်`,
  openNow: 'ယခု ဖွင့်ထားသည်',
  closesAt: (time: string) => `${time} တွင် ပိတ်မည်`,
  closedNow: 'ယခု ပိတ်ထားသည်',
  closedForNow: 'ယာယီပိတ်ထားသည်',
  reopens: (day: string) => `${day}တွင် ပြန်ဖွင့်မည်`,
  hours: 'ဖွင့်ချိန်',
  closed: 'ပိတ်',
  price: 'ဈေးနှုန်း',
  priceLevels: ['သက်သာ', 'အလယ်အလတ်', 'ဈေးကြီး'] as readonly string[],
  perPerson: 'တစ်ဦးလျှင်',
  money: (amount: number) => `${amount.toLocaleString('en-US')} ကျပ်`,
  priceFrom: (amount: string) => `${amount} မှ စ၍`,
  priceUpTo: (amount: string) => `${amount} အထိ`,

  amenities: 'ဤနေရာတွင် ရရှိနိုင်သည်',
  address: 'လိပ်စာ',
  call: 'ဖုန်းခေါ်ရန်',
  website: 'ဝက်ဘ်ဆိုက်',
  links: 'အခြား လင့်များ',
  directions: 'လမ်းညွှန်',
  notFoundTitle: 'ရှာမတွေ့ပါ',
  notFoundBody: 'ဤနေရာကို စာရင်းမှ ဖယ်ရှားပြီးဖြစ်သည်။',
  errorTitle: 'တစ်ခုခု မှားယွင်းနေပါသည်',
  errorBody: 'ဖွင့်၍မရပါ။ အင်တာနက်ချိတ်ဆက်မှုကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။',
  tryAgain: 'ထပ်ကြိုးစားရန်',
  staleNotice: 'သိမ်းထားသော အချက်အလက်ကို ပြသနေသည် - အသစ် မရယူနိုင်ပါ။',
  // Myanmar has no customary short forms for weekdays; the full names are used.
  days: {
    mon: 'တနင်္လာ',
    tue: 'အင်္ဂါ',
    wed: 'ဗုဒ္ဓဟူး',
    thu: 'ကြာသပတေး',
    fri: 'သောကြာ',
    sat: 'စနေ',
    sun: 'တနင်္ဂနွေ',
  },
  otherBranches: 'အခြား ဆိုင်ခွဲများ',
  oneOf: (brand: string, n: number) => `${brand} ဆိုင်ခွဲ ${n} ခုအနက် တစ်ခု`,
  moreBranches: (n: number) => `နောက်ထပ် ဆိုင်ခွဲ ${n} ခု`,
  locations: (n: number) => `ဆိုင်ခွဲ ${n} ခု`,
  seeAllBranches: (brand: string) => `${brand} ဆိုင်ခွဲ အားလုံးကို ကြည့်ရန်`,
}

const DICTIONARIES: Record<Locale, Dictionary> = { en, my }

export function dayLabel(locale: Locale, day: Weekday): string {
  return DICTIONARIES[locale].days[day]
}

// ------------------------------------------------------------------ provider

const STORAGE_KEY = 'place-map:locale'

/** The phone's own language when it is one we support, otherwise English. */
function deviceLocale(): Locale {
  const code = getLocales()[0]?.languageCode
  return isLocale(code) ? code : DEFAULT_LOCALE
}

interface I18n {
  locale: Locale
  text: Dictionary
  toggle: () => void
}

const Context = createContext<I18n | null>(null)

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocale] = useState<Locale | null>(null)

  // A choice made in the app outlives the phone's setting. Read it before the
  // first render, so the first screen does not flash in the wrong language.
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => setLocale(isLocale(saved) ? saved : deviceLocale()))
      .catch(() => setLocale(deviceLocale()))
  }, [])

  const toggle = useCallback(() => {
    setLocale((current) => {
      const next: Locale = current === 'my' ? 'en' : 'my'
      AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {})
      return next
    })
  }, [])

  const value = useMemo(
    () => (locale ? { locale, text: DICTIONARIES[locale], toggle } : null),
    [locale, toggle],
  )

  // Storage answers in a few milliseconds; rendering nothing that long is
  // better than rendering the wrong language and switching under the user.
  if (!value) return null
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useI18n(): I18n {
  const value = useContext(Context)
  if (!value) throw new Error('useI18n must be used inside <LocaleProvider>')
  return value
}
