import { PLACE_COLUMNS, db } from '../db.js'
import type { Env } from '../types.js'
import { internal } from './errors.js'
import { toPlaceSummary, type BranchCounts } from './serialize.js'

/** Shape of a row as PostgREST returns it - jsonb still unresolved. */
type Row = Record<string, unknown>

/**
 * The most sister branches a place page lists. A chain with more is a brand
 * page's job (phase 2); a place page only needs to say "there are others,
 * here are the nearest".
 */
export const BRANCHES_SHOWN = 20

/** The brand id a row points at, if its brand is live. */
function liveBrandId(row: Row): number | null {
  const brand = Array.isArray(row.brand) ? row.brand[0] : row.brand
  if (!brand || typeof brand !== 'object') return null
  if ((brand as Row).is_active === false) return null
  const id = Number((brand as Row).id)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * How many live branches each brand on a page of rows has.
 *
 * "Live" means what a reader can actually reach: the place is active and so is
 * its category - the same two conditions every public list applies, so the
 * count never promises a branch that no list would show.
 *
 * One query per page, however many brands are on it, and none at all for a
 * page of independent places - which is most pages.
 */
export async function branchCounts(env: Env, rows: Row[]): Promise<BranchCounts> {
  const ids = [...new Set(rows.map(liveBrandId).filter((id): id is number => id !== null))]
  if (ids.length === 0) return new Map()

  const { data, error } = await db(env)
    .from('places')
    .select('brand_id, category:categories!inner(is_active)')
    .in('brand_id', ids)
    .eq('is_active', true)
    .eq('category.is_active', true)

  if (error) throw internal(error.message)

  const counts = new Map<number, number>()
  for (const row of data ?? []) {
    const id = Number(row.brand_id)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** List rows with their brands' branch counts filled in. */
export async function toPlaceSummaries(env: Env, rows: Row[], lang: string, fallback: string) {
  const counts = await branchCounts(env, rows)
  return rows.map((row) => toPlaceSummary(env, row, lang, fallback, counts))
}

/**
 * A place's sister branches: the other live places of the same live brand,
 * in the editor's order. Empty for a place without a brand.
 */
export async function siblingBranches(env: Env, row: Row): Promise<Row[]> {
  const brandId = liveBrandId(row)
  if (brandId === null) return []

  const { data, error } = await db(env)
    .from('places')
    .select(PLACE_COLUMNS)
    .eq('brand_id', brandId)
    .neq('id', Number(row.id))
    .eq('is_active', true)
    .eq('category.is_active', true)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true })
    .limit(BRANCHES_SHOWN)

  if (error) throw internal(error.message)
  return (data ?? []) as Row[]
}
