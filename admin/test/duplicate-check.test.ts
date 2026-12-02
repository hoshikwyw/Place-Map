import { describe, expect, it, vi } from 'vitest'

// The component file imports a server action; only its wording is tested here.
vi.mock('@/actions/places', () => ({ checkDuplicates: async () => [] }))
const { why } = await import('@/components/duplicate-check')

const match = (over: Record<string, unknown>) =>
  ({ id: 1, slug: 's', name: { en: 'A' }, branch: null, is_active: true, distance_m: null, reasons: [], ...over }) as never

describe('why a place looks like a duplicate', () => {
  it('names the reason', () => {
    expect(why(match({ reasons: ['same_name'] }))).toBe('same name')
    expect(why(match({ reasons: ['similar_name'] }))).toBe('similar name')
  })

  it('says how far, in metres close by and kilometres further off', () => {
    expect(why(match({ reasons: ['nearby'], distance_m: 12 }))).toBe('12 m away')
    expect(why(match({ reasons: ['same_name', 'nearby'], distance_m: 12 }))).toBe('same name, 12 m away')
    expect(why(match({ reasons: ['similar_name'], distance_m: 2400 }))).toBe('similar name, 2.4 km away')
  })

  it('lets "same branch" stand for the name too', () => {
    expect(why(match({ reasons: ['same_branch', 'same_name'] }))).toBe('same branch')
  })

  it('mentions a hidden place', () => {
    expect(why(match({ reasons: ['same_name'], is_active: false }))).toBe('same name, hidden')
  })
})
