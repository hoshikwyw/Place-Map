import { distanceMeters, type SimilarPlace, type SimilarReason } from '@place-map/shared'

/**
 * Is the place being entered already in the directory?
 *
 * Done here rather than in Postgres: the directory is a few hundred places,
 * one query brings every name and pin, and the rules below read better as
 * code than as SQL - nor does it need an extension (pg_trgm) to be enabled.
 */

/** Closer than this, two places are worth a look whatever they are called. */
export const NEAR_M = 30
/** Names at least this alike (0-1) count as the same name written differently. */
export const SIMILAR_NAME = 0.6

export interface Candidate {
  id: number
  slug: string
  name: Record<string, string> | null
  branch: Record<string, string> | null
  brand_id: number | null
  lat: number | null
  lng: number | null
  is_active: boolean
}

export interface Probe {
  /** Every name typed, any language. */
  names: string[]
  branches: string[]
  brandId: number | null
  lat: number | null
  lng: number | null
  /** The place being edited, which is not its own duplicate. */
  exclude: number | null
}

/**
 * Lower-case, compatibility-folded, without punctuation, symbols or repeated
 * spaces: "Shwe Ba Tea-House!" and "shwe ba tea house" are one name. Myanmar
 * letters have no case and come through untouched, combining marks included.
 */
export function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function trigrams(text: string): Map<string, number> {
  const padded = `  ${text} `
  const counts = new Map<string, number>()
  const chars = [...padded]
  for (let index = 0; index + 3 <= chars.length; index++) {
    const gram = chars.slice(index, index + 3).join('')
    counts.set(gram, (counts.get(gram) ?? 0) + 1)
  }
  return counts
}

/**
 * How alike two normalised names are, 0-1. Equal is 1; one inside the other
 * ("Rangoon Tea House" and "Rangoon Tea House Pansodan") is 0.8 when the
 * shorter is a real word or two; otherwise the overlap of their three-letter
 * pieces (Dice), which forgives a typo or a swapped letter.
 */
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const shorter = a.length <= b.length ? a : b
  const longer = shorter === a ? b : a
  if ([...shorter].length >= 4 && longer.includes(shorter)) return 0.8

  const left = trigrams(a)
  const right = trigrams(b)
  let shared = 0
  let total = 0
  for (const count of left.values()) total += count
  for (const count of right.values()) total += count
  for (const [gram, count] of left) shared += Math.min(count, right.get(gram) ?? 0)
  return total === 0 ? 0 : (2 * shared) / total
}

const values = (field: Record<string, string> | null): string[] =>
  field ? Object.values(field).filter((value): value is string => typeof value === 'string') : []

export function findSimilar(probe: Probe, candidates: Candidate[], limit: number): SimilarPlace[] {
  const names = [...new Set(probe.names.map(normalise).filter(Boolean))]
  const branches = new Set(probe.branches.map(normalise).filter(Boolean))
  const point = probe.lat != null && probe.lng != null ? { lat: probe.lat, lng: probe.lng } : null

  const found: (SimilarPlace & { score: number })[] = []

  for (const place of candidates) {
    if (place.id === probe.exclude) continue

    let likeness = 0
    for (const theirs of values(place.name).map(normalise)) {
      for (const ours of names) likeness = Math.max(likeness, nameSimilarity(ours, theirs))
    }

    const distance =
      point && place.lat != null && place.lng != null
        ? Math.round(distanceMeters(point, { lat: place.lat, lng: place.lng }))
        : null
    const near = distance !== null && distance <= NEAR_M

    // Branches of one brand share a name by design - "Shwe Ba" in Junction
    // City and "Shwe Ba" in Sanchaung are two places. Between them only the
    // same branch name, or the same spot, means one place entered twice.
    const sameBrand = probe.brandId != null && place.brand_id === probe.brandId
    const sameBranch = sameBrand && values(place.branch).some((branch) => branches.has(normalise(branch)))

    const reasons: SimilarReason[] = []
    if (sameBranch) reasons.push('same_branch')
    if (!sameBrand || sameBranch) {
      if (likeness === 1) reasons.push('same_name')
      else if (likeness >= SIMILAR_NAME) reasons.push('similar_name')
    }
    if (near) reasons.push('nearby')
    if (reasons.length === 0) continue

    found.push({
      id: place.id,
      slug: place.slug,
      name: place.name ?? {},
      branch: place.branch,
      is_active: place.is_active,
      distance_m: distance,
      reasons,
      // Same branch outranks a name, a name outranks being next door, and
      // closer breaks ties.
      score: (sameBranch ? 4 : 0) + (reasons.includes('same_name') || reasons.includes('similar_name') ? likeness * 2 : 0) + (near ? 1 : 0) - (distance ?? 10_000) / 1e6,
    })
  }

  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _score, ...place }) => place)
}
