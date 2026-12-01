// Reads for the industry project pages (docs/industry-project/design.md):
// the caller's projects with their stored bills, the altcorps a project can
// take freelance jobs from, and the Jita split of each need. Every read is on
// the caller's cookie session, so RLS decides what comes back.
import type { SupabaseClient } from '@supabase/supabase-js'
import { ascend, filter, groupBy, map, sortWith, uniq } from 'ramda'

import { sdeSupabase } from '@/utils/supabase/sde'

import { splitPrice } from '../lift'
import { fetchGrantOverview } from '../../account/registrations/matrixData'
import { fetchDirectorships } from '../../structure/directors'
import type { Assumption } from './bill'
import {
  CORP_FREELANCE_SCOPE,
  corporationAccess,
  FREELANCE_JOB,
  type Beat,
  type CorporationAccess,
  type FreelanceJob,
} from './freelance'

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

// `directorRegistrationId` is the caller's own character that proved the
// altcorp rule, so a notice about the corporation can name it.
export type Altcorp = { corporationId: number; name: string; directorRegistrationId: string }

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
  const directorships = await fetchDirectorships(supabase, 'corp-assets')
  const names = await corporationNames(
    supabase,
    map((g) => g.corporationId, directorships)
  )
  return byName(
    map(
      (g): Altcorp => ({
        corporationId: g.corporationId,
        name: corporationLabel(names, g.corporationId),
        directorRegistrationId: g.registrationId,
      }),
      directorships
    )
  )
}

// ── Freelance jobs ─────────────────────────────────────────────────────────

type FreelanceRow = {
  job_id: string
  name: string
  state: string
  method: string | null
  item_type_ids: Array<number | string> | null
  item_group_ids: Array<number | string> | null
  office_location_ids: Array<number | string> | null
  progress_current: number | string
  progress_desired: number | string
  submission_multiplier: number | string | null
  reward_per_contribution: number | string | null
  expires_at: string | null
  last_modified: string
}

const FREELANCE_COLUMNS =
  'job_id, name, state, method, item_type_ids, item_group_ids, office_location_ids, progress_current, ' +
  'progress_desired, submission_multiplier, reward_per_contribution, expires_at, last_modified'

const numbers = (ids: Array<number | string> | null): number[] => map(Number, ids ?? [])

const toFreelanceJob = (r: FreelanceRow): FreelanceJob => ({
  jobId: r.job_id,
  name: r.name,
  state: r.state,
  method: r.method,
  itemTypeIds: numbers(r.item_type_ids),
  itemGroupIds: numbers(r.item_group_ids),
  officeLocationIds: numbers(r.office_location_ids),
  progressCurrent: Number(r.progress_current),
  progressDesired: Number(r.progress_desired),
  submissionMultiplier: toNumber(r.submission_multiplier),
  rewardPerContribution: toNumber(r.reward_per_contribution),
  expiresAt: r.expires_at,
  lastModified: r.last_modified,
})

// More active jobs than this in one corporation are not all shown.
const ACTIVE_JOBS_LIMIT = 500

// The active freelance jobs of a corporation, as the extract stored them
// (corp-freelance-jobs). RLS answers only for a corporation that a character
// of the caller's directs or manages; for any other it answers nothing.
export const loadActiveFreelanceJobs = async (
  supabase: SupabaseClient,
  corporationId: number
): Promise<FreelanceJob[]> => {
  const { data, error } = await supabase
    .from('corp_freelance_job')
    .select(FREELANCE_COLUMNS)
    .eq('corporation_id', corporationId)
    .eq('state', 'Active')
    .order('name')
    .limit(ACTIVE_JOBS_LIMIT)
    .returns<FreelanceRow[]>()
  if (error) console.error(`[industry project] freelance jobs failed: ${error.message}`)
  return map(toFreelanceJob, data ?? [])
}

// ── Access to a corporation's freelance jobs ───────────────────────────────

export type OwnCharacter = { registrationId: string; name: string; corporationId: number | null }

type RegistrationRow = { id: string; name: string | null; corporation_id: number | string | null }

// The caller's characters (RLS: own rows only).
export const loadOwnCharacters = async (supabase: SupabaseClient): Promise<OwnCharacter[]> => {
  const { data } = await supabase.from('registration').select('id, name, corporation_id').returns<RegistrationRow[]>()
  return map(
    (r): OwnCharacter => ({
      registrationId: r.id,
      name: r.name ?? 'a character',
      corporationId: r.corporation_id == null ? null : Number(r.corporation_id),
    }),
    data ?? []
  )
}

type BeatRow = {
  job: string
  registration_id: string | null
  corporation_id: number | string | null
  ended_at: string
  ok: boolean | null
  error: string | null
  skipped_reason: string | null
}

// The latest finished run of the freelance extract for each puller of each
// of these corporations. The heartbeat policy shows the caller the rows of a
// corporation one of their characters is in.
const loadFreelanceBeats = async (
  supabase: SupabaseClient,
  corporationIds: readonly number[]
): Promise<Record<string, Beat[]>> => {
  const { data, error } = await supabase
    .rpc('latest_heartbeats')
    .eq('job', FREELANCE_JOB)
    .in('corporation_id', [...corporationIds])
    .returns<BeatRow[]>()
  if (error) console.error(`[industry project] heartbeats failed: ${error.message}`)
  const rows = (data ?? []) as BeatRow[]
  return map(
    (group: BeatRow[] | undefined) =>
      map(
        (r): Beat => ({
          registrationId: r.registration_id,
          endedAt: r.ended_at,
          ok: r.ok,
          error: r.error,
          skippedReason: r.skipped_reason,
        }),
        group ?? []
      ),
    groupBy((r: BeatRow) => String(r.corporation_id), rows)
  ) as Record<string, Beat[]>
}

// Our access to the freelance jobs of each of these corporations
// (freelance.ts corporationAccess): from the grants of the caller's
// characters there and from the last pulls. The grant read is the one the
// registrations page makes (token scopes, on the service role, for the
// caller's own registrations only).
export const loadFreelanceAccess = async (
  supabase: SupabaseClient,
  userId: string,
  corporationIds: readonly number[]
): Promise<Record<number, CorporationAccess>> => {
  const ids = uniq(corporationIds)
  if (ids.length === 0) return {}
  const [characters, beats] = await Promise.all([loadOwnCharacters(supabase), loadFreelanceBeats(supabase, ids)])
  const { grantedByRegistration } = await fetchGrantOverview(
    supabase,
    userId,
    map((c) => c.registrationId, characters)
  )
  const grantedIn = (corporationId: number): boolean =>
    filter(
      (c) =>
        c.corporationId === corporationId &&
        (grantedByRegistration.get(c.registrationId)?.has(CORP_FREELANCE_SCOPE) ?? false),
      characters
    ).length > 0
  return Object.fromEntries(
    map(
      (corporationId): [number, CorporationAccess] => [
        corporationId,
        corporationAccess(grantedIn(corporationId), beats[String(corporationId)] ?? []),
      ],
      ids
    )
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
