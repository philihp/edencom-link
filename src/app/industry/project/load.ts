// Reads for the industry project pages (docs/industry-project/design.md):
// the caller's projects with their stored bills, the altcorps a project can
// take freelance jobs from, and the Jita split of each need. Every read is on
// the caller's cookie session, so RLS decides what comes back.
import type { SupabaseClient } from '@supabase/supabase-js'
import { ascend, chain, filter, forEach, groupBy, indexBy, map, sortWith, uniq } from 'ramda'

import { getBlueprintsForProducts } from '@/sdeBlueprints'
import { sdeSupabase } from '@/utils/supabase/sde'

import { splitPrice } from '../lift'
import { fetchGrantOverview } from '../../account/registrations/matrixData'
import { fetchDirectorships } from '../../structure/directors'
import type { Assumption } from './bill'
import type { Participant, PilotCorporation } from './contributors'
import {
  CORP_FREELANCE_SCOPE,
  corporationAccess,
  deliveredByType,
  FREELANCE_JOB,
  type Beat,
  type CorporationAccess,
  type FreelanceJob,
  type JobLinks,
  type LinkedJob,
} from './freelance'
import type { Recipe } from './materials'
import { orderSlugs, type ProjectSlug } from './slugList'
import type { ProgressPoint } from './timeline'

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
  // The owner's markdown text, or null.
  description: string | null
  // The readable address, /industry/project/<slug>, or null (slug.ts).
  slug: string | null
  corporationId: number | null
  blueprintTypeId: number
  productTypeId: number
  materialEfficiency: number
  assumption: Assumption
  status: ProjectStatus
  // The owner's switch for the thank-you EVE mail.
  thankContributors: boolean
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
  description: string | null
  slug: string | null
  corporation_id: number | string | null
  blueprint_type_id: number | string
  product_type_id: number | string
  material_efficiency: number
  role_bonus: number | string
  rig_bonus: number | string
  security_multiplier: number | string
  status: ProjectStatus
  thank_contributors: boolean
  created_at: string
  user_id: string
  industry_project_need: NeedRow[] | null
}

const PROJECT_COLUMNS =
  'id, name, description, slug, corporation_id, blueprint_type_id, product_type_id, material_efficiency, role_bonus, rig_bonus, ' +
  'security_multiplier, status, thank_contributors, created_at, user_id, ' +
  'industry_project_need(type_id, base_quantity, quantity, buildable, position)'

const byPosition = sortWith<ProjectNeed>([ascend((n) => n.position)])

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  description: r.description ?? null,
  slug: r.slug ?? null,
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
  thankContributors: r.thank_contributors,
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
// Every slug of a project, for its owner (industry_project_slug, RLS: the
// owner's projects only), in the order the page shows them (slugList.ts).
export const loadProjectSlugs = async (supabase: SupabaseClient, projectId: string): Promise<ProjectSlug[]> => {
  const { data, error } = await supabase
    .from('industry_project_slug')
    .select('slug, created_at, last_used_at')
    .eq('project_id', projectId)
    .returns<{ slug: string; created_at: string; last_used_at: string }[]>()
  if (error) throw new Error(`[industry project] slugs of ${projectId} were not read: ${error.message}`)
  return orderSlugs(map((r) => ({ slug: r.slug, createdAt: r.created_at, lastUsedAt: r.last_used_at }), data ?? []))
}

export const loadOwnProjects = async (supabase: SupabaseClient, userId: string): Promise<Project[]> => {
  const { data, error } = await supabase
    .from('industry_project')
    .select(PROJECT_COLUMNS)
    .eq('user_id', userId)
    .returns<ProjectRow[]>()
  if (error) console.error(`[industry project] list failed: ${error.message}`)
  return inListOrder(map(toProject, data ?? []))
}

// The corporations that have an open project of the caller's: the ones whose
// freelance jobs are pulled, and that the caller can ask a pull for.
export const loadOpenProjectCorporations = async (supabase: SupabaseClient, userId: string): Promise<Set<number>> => {
  const { data, error } = await supabase
    .from('industry_project')
    .select('corporation_id')
    .eq('user_id', userId)
    .eq('status', 'open')
    .not('corporation_id', 'is', null)
    .returns<{ corporation_id: number }[]>()
  if (error) console.error(`[industry project] open projects failed: ${error.message}`)
  return new Set(map((r) => Number(r.corporation_id), data ?? []))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isProjectId = (raw: string): boolean => UUID.test(raw)

// A freelance job id is a uuid too.
export const isJobId = (raw: string): boolean => UUID.test(raw)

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

// One project with the account that owns it, or null, with no test of who
// asks. For the service role only: the caller decides who can see the project
// (access.ts) before anything of it goes to a page.
export const loadProjectWithOwner = async (
  supabase: SupabaseClient,
  id: string
): Promise<{ project: Project; userId: string } | null> => {
  if (!isProjectId(id)) return null
  const { data, error } = await supabase
    .from('industry_project')
    .select(PROJECT_COLUMNS)
    .eq('id', id)
    .maybeSingle<ProjectRow>()
  if (error) console.error(`[industry project] read failed: ${error.message}`)
  return data ? { project: toProject(data), userId: data.user_id } : null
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
  reward_remaining: number | string | null
  expires_at: string | null
  last_modified: string
  participant_limit: number | string | null
}

const FREELANCE_COLUMNS =
  'job_id, name, state, method, item_type_ids, item_group_ids, office_location_ids, progress_current, ' +
  'progress_desired, submission_multiplier, reward_per_contribution, reward_remaining, expires_at, last_modified, ' +
  'participant_limit'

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
  rewardRemaining: toNumber(r.reward_remaining),
  expiresAt: r.expires_at,
  lastModified: r.last_modified,
  participantLimit: toNumber(r.participant_limit),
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

// Jobs that are not active any more, took units in, and take a type of the
// bill: the ones a link by hand can still count. RLS as above.
const CLOSED_JOBS_LIMIT = 200

export const loadClosedFreelanceJobs = async (
  supabase: SupabaseClient,
  corporationId: number,
  typeIds: readonly number[]
): Promise<FreelanceJob[]> => {
  if (typeIds.length === 0) return []
  const { data, error } = await supabase
    .from('corp_freelance_job')
    .select(FREELANCE_COLUMNS)
    .eq('corporation_id', corporationId)
    .neq('state', 'Active')
    .gt('progress_current', 0)
    .overlaps('item_type_ids', [...typeIds])
    .order('last_modified', { ascending: false })
    .limit(CLOSED_JOBS_LIMIT)
    .returns<FreelanceRow[]>()
  if (error) console.error(`[industry project] closed freelance jobs failed: ${error.message}`)
  return map(toFreelanceJob, data ?? [])
}

// One job of a corporation, or null: not there, or not the caller's to read.
export const loadCorporationJob = async (
  supabase: SupabaseClient,
  corporationId: number,
  jobId: string
): Promise<FreelanceJob | null> => {
  const { data, error } = await supabase
    .from('corp_freelance_job')
    .select(FREELANCE_COLUMNS)
    .eq('corporation_id', corporationId)
    .eq('job_id', jobId)
    .maybeSingle<FreelanceRow>()
  if (error) console.error(`[industry project] freelance job failed: ${error.message}`)
  return data ? toFreelanceJob(data) : null
}

// ── Links from a job to a need ─────────────────────────────────────────────

const READ_PAGE = 1000
const IN_CHUNK = 200

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

// Every row a query matches, past PostgREST's row cap. `page(from, to)`
// answers one range of the query, in a fixed order. A failed page ends the
// read with what came before it.
export const readAll = async <T>(
  label: string,
  page: (from: number, to: number) => Page<T>,
  from = 0,
  acc: T[] = []
): Promise<T[]> => {
  const { data, error } = await page(from, from + READ_PAGE - 1)
  if (error) {
    console.error(`[industry project] ${label} failed: ${error.message}`)
    return acc
  }
  forEach((row: T) => acc.push(row), data ?? [])
  return (data ?? []).length < READ_PAGE ? acc : readAll(label, page, from + READ_PAGE, acc)
}

const chunksOf = <T>(size: number, items: readonly T[]): T[][] =>
  items.length === 0 ? [] : [items.slice(0, size), ...chunksOf(size, items.slice(size))]

type BindingRow = { job_id: string; project_id: string; type_id: number | string; source: 'auto' | 'manual' }

// Every link of the caller's projects (RLS: the projects the caller owns).
const loadOwnBindings = (supabase: SupabaseClient): Promise<BindingRow[]> =>
  readAll<BindingRow>('links', (from, to) =>
    supabase
      .from('industry_project_binding')
      .select('job_id, project_id, type_id, source')
      .order('job_id')
      .range(from, to)
      .returns<BindingRow[]>()
  )

const loadJobsById = async (supabase: SupabaseClient, jobIds: readonly string[]): Promise<FreelanceJob[]> => {
  const pages = await Promise.all(
    map(
      (ids) =>
        supabase.from('corp_freelance_job').select(FREELANCE_COLUMNS).in('job_id', ids).returns<FreelanceRow[]>(),
      chunksOf(IN_CHUNK, uniq(jobIds))
    )
  )
  return map(
    toFreelanceJob,
    chain(({ data, error }) => {
      if (error) console.error(`[industry project] linked jobs failed: ${error.message}`)
      return data ?? []
    }, pages)
  )
}

const linkedJobs = (bindings: readonly BindingRow[], jobs: readonly FreelanceJob[]): LinkedJob[] => {
  const byId = indexBy((j: FreelanceJob) => j.jobId, [...jobs])
  return chain(
    (b: BindingRow): LinkedJob[] =>
      byId[b.job_id] ? [{ typeId: Number(b.type_id), source: b.source, job: byId[b.job_id] }] : [],
    [...bindings]
  )
}

const byJobName = sortWith<LinkedJob>([ascend((l) => l.job.name.toLowerCase()), ascend((l) => l.job.jobId)])

export type ProjectLinks = {
  // The jobs this project holds, with the need each fills.
  linked: LinkedJob[]
  // What the "not linked" list needs to know about the other jobs.
  links: JobLinks
}

type HoldRow = { job_id: string }
type ProjectNameRow = { id: string; name: string }

// The links of one project of the caller's, and where the corporation's
// other jobs stand: held by another project of the caller, or taken off by
// hand.
export const loadProjectLinks = async (
  supabase: SupabaseClient,
  userId: string,
  projectId: string
): Promise<ProjectLinks> => {
  const [bindings, holds, projects] = await Promise.all([
    loadOwnBindings(supabase),
    supabase.from('industry_project_binding_hold').select('job_id').returns<HoldRow[]>(),
    supabase.from('industry_project').select('id, name').eq('user_id', userId).returns<ProjectNameRow[]>(),
  ])
  const here = filter((b: BindingRow) => b.project_id === projectId, bindings)
  const jobs = await loadJobsById(
    supabase,
    map((b) => b.job_id, here)
  )
  const names = Object.fromEntries(map((p): [string, string] => [p.id, p.name], projects.data ?? []))
  return {
    linked: byJobName(linkedJobs(here, jobs)),
    links: {
      here: new Set(map((b) => b.job_id, here)),
      elsewhere: new Map(
        map(
          (b: BindingRow): [string, { projectId: string; projectName: string }] => [
            b.job_id,
            { projectId: b.project_id, projectName: names[b.project_id] ?? 'another project' },
          ],
          filter((b: BindingRow) => b.project_id !== projectId, bindings)
        )
      ),
      held: new Set(map((h) => h.job_id, holds.data ?? [])),
    },
  }
}

// The freelance jobs that one project holds, with the need each fills, for a
// read that RLS does not scope: the service role, for a visitor of a shared
// project and for the thank-you mail. The project id is the scope.
export const loadLinkedJobs = async (supabase: SupabaseClient, projectId: string): Promise<LinkedJob[]> => {
  const bindings = await readAll<BindingRow>('links of a project', (from, to) =>
    supabase
      .from('industry_project_binding')
      .select('job_id, project_id, type_id, source')
      .eq('project_id', projectId)
      .order('job_id')
      .range(from, to)
      .returns<BindingRow[]>()
  )
  const jobs = await loadJobsById(
    supabase,
    map((b) => b.job_id, bindings)
  )
  return byJobName(linkedJobs(bindings, jobs))
}

// The units delivered to each need of each of the caller's projects, for the
// tiles of the list page: project id → type id → units.
export const loadDeliveredByProject = async (
  supabase: SupabaseClient
): Promise<Record<string, Record<number, number>>> => {
  const bindings = await loadOwnBindings(supabase)
  const jobs = await loadJobsById(
    supabase,
    map((b) => b.job_id, bindings)
  )
  return map(
    (group: BindingRow[] | undefined) => deliveredByType(linkedJobs(group ?? [], jobs)),
    groupBy((b: BindingRow) => b.project_id, bindings)
  ) as Record<string, Record<number, number>>
}

type ParticipantRow = {
  job_id: string
  character_id: number | string
  name: string
  state: string
  contributed: number | string
}

type AffiliationRow = { character_id: number | string; corporation_id: number | string }

// The corporation each of these pilots is in (character_affiliation, which
// the freelance pull keeps for the pilots of a corporation's jobs), with its
// name. A pilot that no pull read yet is absent.
const loadPilotCorporations = async (
  supabase: SupabaseClient,
  characterIds: readonly number[]
): Promise<Record<number, PilotCorporation>> => {
  const pages = await Promise.all(
    map(
      async (ids) =>
        (
          await supabase
            .from('character_affiliation')
            .select('character_id, corporation_id')
            .in('character_id', ids)
            .returns<AffiliationRow[]>()
        ).data ?? [],
      chunksOf(IN_CHUNK, uniq(characterIds))
    )
  )
  const affiliations = chain((page: AffiliationRow[]) => page, pages)
  const names = await corporationNames(
    supabase,
    map((a) => Number(a.corporation_id), affiliations)
  )
  return Object.fromEntries(
    map(
      (a): [number, PilotCorporation] => [
        Number(a.character_id),
        { corporationId: Number(a.corporation_id), name: names[Number(a.corporation_id)] ?? null },
      ],
      affiliations
    )
  )
}

// Who signed up for these jobs and what each delivered. Empty for jobs that
// only the public listing read: it gives no names.
export const loadParticipants = async (supabase: SupabaseClient, jobIds: readonly string[]): Promise<Participant[]> => {
  const rows = await Promise.all(
    map(
      (ids) =>
        readAll<ParticipantRow>('participants', (from, to) =>
          supabase
            .from('corp_freelance_job_participant')
            .select('job_id, character_id, name, state, contributed')
            .in('job_id', ids)
            .order('job_id')
            .order('character_id')
            .range(from, to)
            .returns<ParticipantRow[]>()
        ),
      chunksOf(IN_CHUNK, uniq(jobIds))
    )
  )
  return map(
    (r: ParticipantRow): Participant => ({
      jobId: r.job_id,
      characterId: Number(r.character_id),
      name: r.name,
      state: r.state,
      contributed: Number(r.contributed),
    }),
    chain((page: ParticipantRow[]) => page, rows)
  )
}

// The same rows, each with the corporation the pilot is in: what the
// contributors list of a project page shows. The thank-you mail reads the
// plain rows, so a pull pays for no read it does not use.
export const withPilotCorporations = async (
  supabase: SupabaseClient,
  participants: readonly Participant[]
): Promise<Participant[]> => {
  const corporations = await loadPilotCorporations(
    supabase,
    map((p) => p.characterId, participants)
  )
  return map((p): Participant => ({ ...p, corporation: corporations[p.characterId] ?? null }), participants)
}

type ProgressRow = { job_id: string; modified_at: string; progress_current: number | string }

// The progress history of these jobs (corp_freelance_job_progress), for the
// value timeline.
export const loadProgressHistory = async (
  supabase: SupabaseClient,
  jobIds: readonly string[]
): Promise<ProgressPoint[]> => {
  const rows = await Promise.all(
    map(
      (ids) =>
        readAll<ProgressRow>('progress history', (from, to) =>
          supabase
            .from('corp_freelance_job_progress')
            .select('job_id, modified_at, progress_current')
            .in('job_id', ids)
            .order('modified_at')
            .order('job_id')
            .range(from, to)
            .returns<ProgressRow[]>()
        ),
      chunksOf(IN_CHUNK, uniq(jobIds))
    )
  )
  return chain(
    (r: ProgressRow): ProgressPoint[] => {
      const at = Date.parse(r.modified_at)
      return Number.isFinite(at) ? [{ jobId: r.job_id, at, progress: Number(r.progress_current) }] : []
    },
    chain((page: ProgressRow[]) => page, rows)
  )
}

// ── Access to a corporation's freelance jobs ───────────────────────────────

export type OwnCharacter = {
  registrationId: string
  characterId: number
  name: string
  corporationId: number | null
}

type RegistrationRow = {
  id: string
  character_id: number | string
  name: string | null
  corporation_id: number | string | null
}

// The caller's characters (RLS: own rows only).
export const loadOwnCharacters = async (supabase: SupabaseClient): Promise<OwnCharacter[]> => {
  const { data } = await supabase
    .from('registration')
    .select('id, character_id, name, corporation_id')
    .returns<RegistrationRow[]>()
  return map(
    (r): OwnCharacter => ({
      registrationId: r.id,
      characterId: Number(r.character_id),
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

// ── Raw materials ──────────────────────────────────────────────────────────

// The blueprint that makes each of these types, as a recipe for one run at
// ME 0 (materials.ts). A type that nothing makes is absent. From the SDE
// mirror, like the blueprint choices.
export const loadRecipes = async (typeIds: readonly number[]): Promise<Record<number, Recipe>> => {
  const blueprints = await getBlueprintsForProducts(typeIds)
  return Object.fromEntries(
    map(
      (b): [number, Recipe] => [
        b.productTypeID,
        {
          productQuantity: b.productQuantity,
          materials: map((m) => ({ typeId: m.typeID, quantity: m.quantity }), b.materials),
        },
      ],
      Object.values(blueprints)
    )
  )
}
