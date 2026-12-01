// Reads for the industry project pages (docs/industry-project/design.md):
// the caller's projects with their stored bills, the altcorps a project can
// take freelance jobs from, and the Jita split of each need. Every read is on
// the caller's cookie session, so RLS decides what comes back.
import type { SupabaseClient } from '@supabase/supabase-js'
import { ascend, map, sortWith, uniq } from 'ramda'

import { sdeSupabase } from '@/utils/supabase/sde'

import { splitPrice } from '../lift'
import { fetchDirectorships } from '../../structure/directors'
import type { Assumption } from './bill'

export type ProjectStatus = 'open' | 'done'

export type ProjectNeed = {
  typeId: number
  baseQuantity: number
  quantity: number
  buildable: boolean
  position: number
}

export type Project = {
  id: string
  name: string
  corporationId: number | null
  blueprintTypeId: number
  productTypeId: number
  materialEfficiency: number
  assumption: Assumption
  status: ProjectStatus
  createdAt: string
  needs: ProjectNeed[]
}

type NeedRow = {
  type_id: number | string
  base_quantity: number | string
  quantity: number | string
  buildable: boolean
  position: number
}

type ProjectRow = {
  id: string
  name: string
  corporation_id: number | string | null
  blueprint_type_id: number | string
  product_type_id: number | string
  material_efficiency: number
  role_bonus: number | string
  rig_bonus: number | string
  security_multiplier: number | string
  status: ProjectStatus
  created_at: string
  industry_project_need: NeedRow[] | null
}

const PROJECT_COLUMNS =
  'id, name, corporation_id, blueprint_type_id, product_type_id, material_efficiency, role_bonus, rig_bonus, ' +
  'security_multiplier, status, created_at, ' +
  'industry_project_need(type_id, base_quantity, quantity, buildable, position)'

const byPosition = sortWith<ProjectNeed>([ascend((n) => n.position)])

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  corporationId: r.corporation_id == null ? null : Number(r.corporation_id),
  blueprintTypeId: Number(r.blueprint_type_id),
  productTypeId: Number(r.product_type_id),
  materialEfficiency: Number(r.material_efficiency),
  assumption: {
    roleBonus: Number(r.role_bonus),
    rigBonus: Number(r.rig_bonus),
    securityMultiplier: Number(r.security_multiplier),
  },
  status: r.status,
  createdAt: r.created_at,
  needs: byPosition(
    map(
      (n): ProjectNeed => ({
        typeId: Number(n.type_id),
        baseQuantity: Number(n.base_quantity),
        quantity: Number(n.quantity),
        buildable: n.buildable,
        position: n.position,
      }),
      r.industry_project_need ?? []
    )
  ),
})

// Open projects first, then the oldest first: the order in which a new
// freelance job looks for a project.
const inListOrder = sortWith<Project>([ascend((p) => Number(p.status !== 'open')), ascend((p) => p.createdAt)])

// The caller's own projects. The user_id filter is belt and braces today and
// the line that keeps "your projects" apart from "shared with you" later.
export const loadOwnProjects = async (supabase: SupabaseClient, userId: string): Promise<Project[]> => {
  const { data, error } = await supabase
    .from('industry_project')
    .select(PROJECT_COLUMNS)
    .eq('user_id', userId)
    .returns<ProjectRow[]>()
  if (error) console.error(`[industry project] list failed: ${error.message}`)
  return inListOrder(map(toProject, data ?? []))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isProjectId = (raw: string): boolean => UUID.test(raw)

// One project of the caller's, or null: not a project id, not there, or not
// the caller's. The three read the same from outside.
export const loadOwnProject = async (supabase: SupabaseClient, userId: string, id: string): Promise<Project | null> => {
  if (!isProjectId(id)) return null
  const { data, error } = await supabase
    .from('industry_project')
    .select(PROJECT_COLUMNS)
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle<ProjectRow>()
  if (error) console.error(`[industry project] read failed: ${error.message}`)
  return data ? toProject(data) : null
}

// ── Altcorps ───────────────────────────────────────────────────────────────

export type Altcorp = { corporationId: number; name: string }

type NameRow = { id: number | string; name: string }

// Corporation names from the universe_name cache, as fetchOwners reads them;
// an id the cache has not learned is absent.
export const corporationNames = async (
  supabase: SupabaseClient,
  corporationIds: readonly number[]
): Promise<Record<number, string>> => {
  const ids = uniq(corporationIds)
  if (ids.length === 0) return {}
  const { data } = await supabase.from('universe_name').select('id, name').in('id', ids).returns<NameRow[]>()
  return Object.fromEntries(map((r): [number, string] => [Number(r.id), r.name], data ?? []))
}

export const corporationLabel = (names: Record<number, string>, corporationId: number): string =>
  names[corporationId] ?? `Corporation #${corporationId}`

const byName = sortWith<Altcorp>([ascend((a) => a.name.toLowerCase())])

// The corporations a project of the caller's can take freelance jobs from:
// the ones a character of the account directs (the altcorp rule, the same
// proof /industry uses, and the one the table's write check repeats).
export const loadAltcorps = async (supabase: SupabaseClient): Promise<Altcorp[]> => {
  const corporationIds = map((g) => g.corporationId, await fetchDirectorships(supabase, 'corp-assets'))
  const names = await corporationNames(supabase, corporationIds)
  return byName(
    map((corporationId) => ({ corporationId, name: corporationLabel(names, corporationId) }), corporationIds)
  )
}

// ── Prices ─────────────────────────────────────────────────────────────────

const JITA_MARKET = 'jita'

type PriceRow = { type_id: number | string; buy_max: number | string | null; sell_min: number | string | null }

const toNumber = (v: number | string | null): number | null => (v == null ? null : Number(v))

// The Jita split of each type, today's: the middle of best bid and best ask.
// A type with no bid and no ask is absent. Public market data, read on the
// anon client like the other captured prices.
export const loadJitaSplit = async (typeIds: readonly number[]): Promise<Record<number, number>> => {
  const ids = uniq(typeIds)
  if (ids.length === 0) return {}
  const { data, error } = await sdeSupabase()
    .from('market_price')
    .select('type_id, buy_max, sell_min')
    .eq('market', JITA_MARKET)
    .in('type_id', ids)
    .returns<PriceRow[]>()
  if (error) console.error(`[industry project] prices failed: ${error.message}`)
  return Object.fromEntries(
    (data ?? []).flatMap((r): Array<[number, number]> => {
      const price = splitPrice(toNumber(r.buy_max), toNumber(r.sell_min))
      return price == null ? [] : [[Number(r.type_id), price]]
    })
  )
}
