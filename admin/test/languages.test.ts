import { describe, expect, it } from 'vitest'
import { aLanguageName, languageName } from '@/lib/languages'

describe('language names on the overview', () => {
  it('says the language, not its code', () => {
    expect(languageName('my')).toBe('Burmese')
    expect(languageName('th')).toBe('TH')
  })

  it('takes the right article', () => {
    expect(aLanguageName('en')).toBe('an English')
    expect(aLanguageName('my')).toBe('a Burmese')
  })
})
