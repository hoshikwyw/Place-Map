/**
 * A locale code's name in the dashboard's own words - "Burmese", not "MY",
 * which reads as an abbreviation of "my". Codes not listed here fall back to
 * the code itself, upper-cased.
 */
const NAMES: Record<string, string> = {
  en: 'English',
  my: 'Burmese',
}

export const languageName = (locale: string) => NAMES[locale] ?? locale.toUpperCase()

/** "an English name", "a Burmese name". */
export const aLanguageName = (locale: string) => {
  const name = languageName(locale)
  return `${/^[AEIOU]/i.test(name) ? 'an' : 'a'} ${name}`
}
