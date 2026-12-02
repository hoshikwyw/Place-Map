/**
 * Places that may be the one being entered (GET /v1/admin/places/similar):
 * the dashboard's "Already here?" while adding or editing a place.
 */

export type SimilarReason = 'same_name' | 'similar_name' | 'same_branch' | 'nearby'

export interface SimilarPlace {
  id: number
  slug: string
  name: Record<string, string>
  branch: Record<string, string> | null
  is_active: boolean
  /** Metres from the point being entered; null when either has no pin. */
  distance_m: number | null
  /** Why it matched, strongest first. */
  reasons: SimilarReason[]
}

/** The most the check returns: past this it is not one duplicate but a common name. */
export const SIMILAR_MAX = 5
