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
 * (a name must end at a word boundary); "Cafe" alone matches nothing, because a
 * name shorter than MIN_NAME is too generic to mean the same business.
 *
 * Places that already have a brand are left out: they have been decided.
 */

/** Shorter than this, a shared name is a coincidence ("Bar", "Cafe"). */
const MIN_NAME = 4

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

/** `short` is `long`, or `long` begins with it and then a new word. */
function namesMatch(short: string, long: string): boolean {
  if (short.length < MIN_NAME) return false
  return long === short || long.startsWith(`${short} `)
}

function sameBusiness(a: PlaceRow, b: PlaceRow): boolean {
  for (const locale of Object.keys(a.name)) {
    const x = a.name[locale] ? normalize(a.name[locale]) : ''
    const y = b.name[locale] ? normalize(b.name[locale]) : ''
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
    for (let n = words.length; n > 0; n--) {
      const prefix = words.slice(0, n).join(' ')
      const key = normalize(prefix)
      if (key && names.every((name) => namesMatch(key, normalize(name)) || normalize(name) === key)) {
        result[locale] = prefix
        break
      }
    }
  }
  return result
}

/**
 * What is left of a place's name after the brand's: "Sanchaung" from
 * "Shwe Ba Sanchaung" - the branch name, when the place was named that way.
 * Null when there is nothing left over.
 */
export function remainder(full: string, brand: string): string | null {
  const rest = full.slice(brand.length).trim()
  return full.toLocaleLowerCase().startsWith(brand.toLocaleLowerCase()) && rest ? rest : null
}

export function findBranchGroups(places: PlaceRow[]): BranchGroup[] {
  const candidates = places.filter((place) => place.brand_id == null)

  // Union-find: a matches b and b matches c puts all three together, even if
  // a and c would not match on their own.
  const parent = candidates.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      if (sameBusiness(candidates[i]!, candidates[j]!)) parent[find(i)] = find(j)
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
