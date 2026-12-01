import type { PlaceRow } from './api'

/**
 * Places that look like branches of one business: the clean-up for a directory
 * that grew before brands existed, where each branch was typed in as its own
 * place - "Shwe Ba", "Shwe Ba", "Shwe Ba Sanchaung".
 *
 * Only a suggestion. Nothing here writes; the Brands screen lists the groups and
 * an editor decides. So the rule is deliberately plain, and errs towards
 * showing a group an editor can ignore rather than hiding a real one:
 *
 *   two places belong together when, in some language, one's name is the
 *   other's - or the start of it, followed by more words.
 *
 * "Shwe Ba" and "Shwe Ba Sanchaung" match; "Shwe Ba" and "Shwe Bakery" do not
 * (a name must end at a word boundary). A shared name of one word does not
 * count as a prefix: "Cafe" is the start of "Cafe Amazon" and of every other
 * cafe, and length cannot tell "Cafe" from "Restaurant" - so a prefix needs at
 * least two words, and a single word only matches an identical name that is
 * long enough not to be generic.
 *
 * Places that already have a brand are left out: they have been decided.
 */

/**
 * One word that is the whole name of two places: shorter than this, it is a
 * kind of place ("Bar", "Cafe", "Hotel"), not one business. Myanmar names have
 * no spaces, so they are always one "word" - this is what lets two places both
 * named "ရွှေခွက်" still group.
 */
const MIN_SINGLE_WORD = 6

export interface BranchGroup {
  /** The shared name, per language: what the brand would be called. */
  name: Record<string, string>
  places: PlaceRow[]
}

/** Lowercase, punctuation to spaces, single spaces. Myanmar text passes through. */
export function normalize(name: string): string {
  return name
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Already normalized. `short` is `long`, or `long` begins with it and then a new word. */
function namesMatch(short: string, long: string): boolean {
  const words = short.split(' ').length
  if (long === short) return words > 1 || [...short].length >= MIN_SINGLE_WORD
  return words > 1 && long.startsWith(`${short} `)
}

/** Each place's names, normalized once - the pairwise loop below reuses them. */
type Normalized = Record<string, string>

function sameBusiness(a: Normalized, b: Normalized): boolean {
  for (const locale of Object.keys(a)) {
    const x = a[locale]
    const y = b[locale]
    if (!x || !y) continue
    if (namesMatch(x, y) || namesMatch(y, x)) return true
  }
  return false
}

/**
 * The words every name in the group starts with, per language - the brand's
 * likely name. "Shwe Ba" for "Shwe Ba" and "Shwe Ba Sanchaung". Taken from the
 * places' own spelling, not the normalized form, so capitals survive.
 */
function sharedName(places: PlaceRow[]): Record<string, string> {
  const result: Record<string, string> = {}
  const locales = new Set(places.flatMap((place) => Object.keys(place.name)))

  for (const locale of locales) {
    const names = places.map((place) => place.name[locale]).filter((name): name is string => Boolean(name))
    if (names.length === 0) continue

    const shortest = [...names].sort((a, b) => a.length - b.length)[0]!
    const words = shortest.split(/\s+/)
    // The longest run of leading words that every name starts with.
    const normalized = names.map(normalize)
    for (let n = words.length; n > 0; n--) {
      const prefix = words.slice(0, n).join(' ')
      const key = normalize(prefix)
      if (key && normalized.every((name) => name === key || namesMatch(key, name))) {
        result[locale] = prefix
        break
      }
    }
  }
  return result
}

/** Punctuation, symbols and spaces - what normalize() turns into a word break. */
const SEPARATOR = /[\s\p{P}\p{S}]/u

/**
 * What is left of a place's name after the brand's: "Sanchaung" from
 * "Shwe Ba Sanchaung" - the branch name, when the place was named that way.
 * Null when there is nothing left over, or when the name does not start with
 * the brand's at all.
 *
 * Matched the way the groups are: ignoring case, punctuation and spacing, so
 * "shwe ba (Ahlone)" splits from a brand spelled "Shwe-Ba". And the
 * punctuation that joined the two goes with the brand: "Shwe Ba (Sanchaung)",
 * "Shwe Ba - Sanchaung" and "Shwe Ba, Sanchaung" all leave "Sanchaung".
 */
export function remainder(full: string, brand: string): string | null {
  const key = normalize(brand)
  if (!key) return null

  // The shortest start of `full` that normalizes to the brand and ends at a
  // word break - so "Shwe Bakery" never yields "kery" from "Shwe Ba".
  for (let end = 1; end <= full.length; end++) {
    if (normalize(full.slice(0, end)) !== key) continue
    if (end < full.length && !SEPARATOR.test(full[end]!)) continue
    const rest = full
      .slice(end)
      .replace(/^[\s\p{P}\p{S}]+/u, '')
      .replace(/[\s\p{P}\p{S}]+$/u, '')
    return rest || null
  }
  return null
}

export function findBranchGroups(places: PlaceRow[]): BranchGroup[] {
  const candidates = places.filter((place) => place.brand_id == null)
  const names: Normalized[] = candidates.map((place) =>
    Object.fromEntries(Object.entries(place.name).map(([locale, name]) => [locale, name ? normalize(name) : ''])),
  )

  // Union-find: a matches b and b matches c puts all three together, even if
  // a and c would not match on their own.
  const parent = candidates.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      if (sameBusiness(names[i]!, names[j]!)) parent[find(i)] = find(j)
    }
  }

  const groups = new Map<number, PlaceRow[]>()
  candidates.forEach((place, i) => {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), place])
  })

  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({ name: sharedName(group), places: group }))
    .filter((group) => Object.keys(group.name).length > 0)
}
