import { randomUUID } from 'node:crypto'

import type { OnDemandTarget } from '@/workflows/lib'

import {
  coalesce,
  corpRepresentatives,
  IN_FLIGHT_MAX_AGE_MS,
  type RecentTask,
  type Registration,
  taskKey,
} from './refreshCoalesce'

// The per-character ESI extracts a refresh fans out, one workflow run per
// character each. Most are named after the ESI endpoint they extract;
// character-status is the combined live-state job that pulls wallet, location,
// implants, and clones in one invocation (see src/jobs/characterStatus.js).
export const PER_CHARACTER_JOBS = [
  'character-assets',
  'character-blueprints',
  'character-orders',
  'character-wallet-transactions',
  'character-wallet-journal',
  'character-mining',
  'character-contracts',
  'character-industry-jobs',
  'character-mercenary-dens',
  'character-fittings',
  'character-mail',
  'character-status',
] as const

// Corp-scoped jobs pull one corp's whole asset/job/transaction set. Fanning one
// run per character (like PER_CHARACTER_JOBS) risks two of the user's
// characters in the same corp racing a concurrent reconcile for it — the
// losing invocation's INSERT collides with the winner's already-committed row
// (`duplicate key value violates unique constraint ..._current_item_idx`),
// which can abort partway through with rows closed but never reopened, so real
// items vanish until a later, non-racing run reinserts them. So, like the
// scheduled per-corporation fan-out (enumerateCorporations in
// src/workflows/lib.ts), each of these starts exactly one workflow run per
// corporation — see dispatchRefresh below, which looks up every character
// (account-wide, not just this batch) known to carry the job's scope for that
// corp and sends the whole group, so forEachCorporation (src/jobs/lib.js) can
// fall back through them if the one representative character chosen for the
// refresh_task/UI row turns out to lack the in-game role — director,
// accountant, etc — the endpoint separately requires.
//
// corp-assets and corp-industry-jobs are included so a newly added character's
// corp data shows up immediately rather than waiting for the next cron. The
// remaining daily corp jobs (corp-structures, corp-blueprints,
// corp-wallet-journal) are deliberately NOT here: they do whole-corp work that
// a per-character fan-out would just redo once per character, and running
// them on every character add isn't worth the extra load. They run on their
// own Vercel Cron schedule instead (see src/app/api/cron/corp-structures,
// corp-blueprints, corp-wallet-journal).
const PER_CORPORATION_JOBS = [
  { job: 'corp-wallet-transactions', loadScope: async () => (await import('@/jobs/corpWalletTransactions.js')).SCOPE },
  { job: 'corp-contracts', loadScope: async () => (await import('@/jobs/corpContracts.js')).SCOPE },
  { job: 'corp-assets', loadScope: async () => (await import('@/jobs/corpAssets.js')).SCOPE },
  { job: 'corp-industry-jobs', loadScope: async () => (await import('@/jobs/corpIndustryJobs.js')).SCOPE },
  // Structures joined the on-demand set with the structure-universe work
  // (docs/structure-universe/design.md). It has to travel with corp-assets:
  // this job carries a structure's state, services, reinforcement windows and
  // fuel timer, while its *rigs* come from corp assets (ESI has no
  // structure-fitting endpoint), so refreshing one without the other leaves
  // half the row stale.
  { job: 'corp-structures', loadScope: async () => (await import('@/jobs/corpStructures.js')).SCOPE },
] as const

export const PER_CORPORATION_JOB_NAMES = PER_CORPORATION_JOBS.map(({ job }) => job)

// corp-freelance-jobs is a corporation's job too, but it is not in the list
// above on purpose: it is pulled only for a corporation with an open industry
// project (docs/industry-project/design.md section 4), so a character add
// must not start it. Its on-demand door is dispatchFreelanceJobs below: the
// refresh button of a project page and of the freelance cell of
// /account/registrations.
const FREELANCE_JOB = 'corp-freelance-jobs'

// Account-wide batch jobs (they process every registration at once), dispatched
// once per refresh with no character.
export const ACCOUNT_JOBS = ['character-directory', 'universe-names'] as const

type Character = { id: string; name: string | null }

// One workflow per on-demand job (phase 5 of the cron → Workflows migration:
// the on-demand path start()s the same per-job workflows the cron routes do,
// passing an OnDemandTarget so the run skips enumeration and tracks its
// refresh_task row — see src/workflows/lib.ts). Imported lazily for the same
// build-time reason as the service client below.
const JOB_WORKFLOWS: Record<string, () => Promise<(target?: OnDemandTarget) => Promise<void>>> = {
  'character-assets': async () => (await import('@/workflows/characterAssets')).characterAssetsWorkflow,
  'character-blueprints': async () => (await import('@/workflows/characterBlueprints')).characterBlueprintsWorkflow,
  'character-orders': async () => (await import('@/workflows/characterOrders')).characterOrdersWorkflow,
  'character-wallet-transactions': async () =>
    (await import('@/workflows/characterWalletTransactions')).characterWalletTransactionsWorkflow,
  'character-wallet-journal': async () =>
    (await import('@/workflows/characterWalletJournal')).characterWalletJournalWorkflow,
  'character-mining': async () => (await import('@/workflows/characterMining')).characterMiningWorkflow,
  'character-contracts': async () => (await import('@/workflows/characterContracts')).characterContractsWorkflow,
  'character-industry-jobs': async () =>
    (await import('@/workflows/characterIndustryJobs')).characterIndustryJobsWorkflow,
  'character-mercenary-dens': async () =>
    (await import('@/workflows/characterMercenaryDens')).characterMercenaryDensWorkflow,
  'character-fittings': async () => (await import('@/workflows/characterFittings')).characterFittingsWorkflow,
  'character-mail': async () => (await import('@/workflows/characterMail')).characterMailWorkflow,
  'character-status': async () => (await import('@/workflows/characterStatus')).characterStatusWorkflow,
  'corp-wallet-transactions': async () =>
    (await import('@/workflows/corpWalletTransactions')).corpWalletTransactionsWorkflow,
  'corp-contracts': async () => (await import('@/workflows/corpContracts')).corpContractsWorkflow,
  'corp-assets': async () => (await import('@/workflows/corpAssets')).corpAssetsWorkflow,
  'corp-industry-jobs': async () => (await import('@/workflows/corpIndustryJobs')).corpIndustryJobsWorkflow,
  'character-directory': async () => (await import('@/workflows/characterDirectory')).characterDirectoryWorkflow,
  'universe-names': async () => (await import('@/workflows/universeNames')).universeNamesWorkflow,
  'industry-systems': async () => (await import('@/workflows/industrySystems')).industrySystemsWorkflow,
  'market-prices': async () => (await import('@/workflows/marketPrices')).marketPricesWorkflow,
  'market-adjusted-prices': async () => (await import('@/workflows/marketAdjustedPrices')).marketAdjustedPricesWorkflow,
  'market-depth': async () => (await import('@/workflows/marketDepth')).marketDepthWorkflow,
  'corp-structures': async () => (await import('@/workflows/corpStructures')).corpStructuresWorkflow,
  [FREELANCE_JOB]: async () => (await import('@/workflows/corpFreelanceJobs')).corpFreelanceJobsWorkflow,
  'structure-directory': async () => (await import('@/workflows/structureDirectory')).structureDirectoryWorkflow,
  'public-contracts': async () => (await import('@/workflows/publicContracts')).publicContractsWorkflow,
}

// Start one on-demand workflow run: the job's workflow, given the target that
// pins it to the task's characters and refresh_task row.
const startJobWorkflow = async (job: string, target: OnDemandTarget) => {
  const loadWorkflow = JOB_WORKFLOWS[job]
  if (!loadWorkflow) throw new Error(`no workflow for on-demand job: ${job}`)
  const { start } = await import('workflow/api')
  return start(await loadWorkflow(), [target])
}

// What the dispatcher needs to know about the account before starting
// anything: every registration's corporation (for keying corp-scoped work
// and for deciding which corporations a batch introduces), and the account's
// recent tasks keyed the same way, so a request already in flight or just
// answered is not started again (refreshCoalesce.ts).
type Sudo = Awaited<typeof import('@/supabase.js')>['sudoSupabase']

const loadAccountRegistrations = async (sudoSupabase: Sudo, userId: string): Promise<Registration[]> => {
  const { data, error } = await sudoSupabase.from('registration').select('id, corporation_id').eq('user_id', userId)
  if (error) throw error
  return (data ?? []).map((r: { id: string; corporation_id: number | string | null }) => ({
    id: r.id,
    corporationId: r.corporation_id == null ? null : Number(r.corporation_id),
  }))
}

const isCorpScoped = (job: string) =>
  job === FREELANCE_JOB || (PER_CORPORATION_JOB_NAMES as readonly string[]).includes(job)

const keyFor = (job: string, registrationId: string | null, corporationById: Map<string, number | null>) =>
  taskKey({
    job,
    registrationId,
    corporationId: registrationId == null ? null : corporationById.get(registrationId),
    corpScoped: isCorpScoped(job),
  })

const loadRecentTasks = async (
  sudoSupabase: Sudo,
  userId: string,
  corporationById: Map<string, number | null>,
  now: number
): Promise<RecentTask[]> => {
  const { data, error } = await sudoSupabase
    .from('refresh_task')
    .select('job, registration_id, status, created_at')
    .eq('user_id', userId)
    .gt('created_at', new Date(now - IN_FLIGHT_MAX_AGE_MS).toISOString())
  if (error) throw error
  return (data ?? []).map((t: { job: string; registration_id: string | null; status: string; created_at: string }) => ({
    key: keyFor(t.job, t.registration_id, corporationById),
    status: t.status,
    createdAt: t.created_at,
  }))
}

// Run every on-demand ESI extract for the given characters: insert a
// refresh_task row per unit of work (a per-character job for one character, or an
// account-wide job) and start a matching workflow run targeted at that row's
// id, whose step flips it running -> done/error, live on /jobs.
// Used when a character is added; the per-cell refresh buttons go through
// dispatchSingleJob below instead. Uses the service role, so callers must pass
// a userId they've already authorized.
export const dispatchRefresh = async (userId: string, characters: Character[]): Promise<string> => {
  const batchId = randomUUID()
  const now = Date.now()

  // Imported lazily so importing this module never pulls the service client / queue
  // setup into a page bundle or `next build`.
  const { sudoSupabase } = await import('@/supabase.js')

  const account = await loadAccountRegistrations(sudoSupabase, userId)
  const corporationById = new Map<string, number | null>(account.map((r) => [r.id, r.corporationId]))
  // One representative per corporation the batch introduces to the account
  // (refreshCoalesce.ts): a character added to a corp another character of
  // the account is already in starts no corp job — that corp's scheduled
  // runs already cover it.
  const corpScopedCharacters = corpRepresentatives(
    characters.map((c) => ({ ...c, corporationId: corporationById.get(c.id) ?? null })),
    account
  )

  // For each corp-scoped job, group every account-wide character carrying its
  // scope by corporation, so the message sent for a corp's task isn't limited
  // to just the one representative character chosen above.
  const { groupRegistrationIdsByCorporation } = await import('@/supabase.js')
  const corpGroupsByJob = new Map<string, Map<number, string[]>>()
  await Promise.all(
    PER_CORPORATION_JOBS.map(async ({ job, loadScope }) => {
      const scope = await loadScope()
      const { byCorp } = await groupRegistrationIdsByCorporation([scope])
      corpGroupsByJob.set(job, byCorp)
    })
  )

  const wanted = [
    ...PER_CHARACTER_JOBS.flatMap((job) =>
      characters.map((c) => ({
        batch_id: batchId,
        user_id: userId,
        job,
        registration_id: c.id,
        character_name: c.name,
      }))
    ),
    ...PER_CORPORATION_JOBS.flatMap(({ job }) =>
      corpScopedCharacters.map((c) => ({
        batch_id: batchId,
        user_id: userId,
        job,
        registration_id: c.id,
        character_name: c.name,
      }))
    ),
    ...ACCOUNT_JOBS.map((job) => ({
      batch_id: batchId,
      user_id: userId,
      job,
      registration_id: null as string | null,
      character_name: null as string | null,
    })),
  ].map((t) => ({ ...t, key: keyFor(t.job, t.registration_id, corporationById) }))

  // Work a recent task already covers is not started again: the same
  // character's jobs from a second press, the same corporation's from a
  // second alt, the account-wide ones from any of it.
  const { kept, skipped } = coalesce(wanted, await loadRecentTasks(sudoSupabase, userId, corporationById, now), now)
  if (skipped.length > 0) {
    console.log(`[dispatchRefresh] ${skipped.length} task(s) already covered by a recent run, not started again`)
  }
  if (kept.length === 0) return batchId
  const tasks = kept.map(({ key: _key, ...task }) => task)

  const { data: inserted, error } = await sudoSupabase
    .from('refresh_task')
    .insert(tasks)
    .select('id, job, registration_id')
  if (error) {
    throw error
  }

  // A corp-scoped task's workflow target carries every scoped character for
  // its corporation (see corpGroupsByJob above); every other task's target
  // carries just its own single character (or none, for the account-wide jobs).
  const registrationIdsForTask = (t: { job: string; registration_id: string | null }): string[] | undefined => {
    if (t.registration_id == null) return undefined
    const byCorp = corpGroupsByJob.get(t.job)
    if (!byCorp) return [t.registration_id]
    const corporationId = corporationById.get(t.registration_id)
    if (corporationId == null) return [t.registration_id]
    return byCorp.get(corporationId) ?? [t.registration_id]
  }

  const started = await Promise.all(
    (inserted ?? []).map((t) => startJobWorkflow(t.job, { registrationIds: registrationIdsForTask(t), taskId: t.id }))
  )
  console.log(`[dispatchRefresh] started ${started.length} workflow runs`)

  return batchId
}

// One *row* of the /jobs Characters section: the same per-character work
// dispatchSingleJob does, for every one of the caller's characters at once,
// under a single batch_id so Recent activity reads it as the one action it was
// rather than as N unrelated kicks. Per-character jobs only — a corp job's unit
// of work is the corporation, not the character, and fanning one run per
// character is exactly the concurrent-reconcile race PER_CORPORATION_JOBS
// exists to avoid. Uses the service role, so callers must pass a userId they've
// already authorized, and characters they've confirmed belong to it.
export const dispatchJobForCharacters = async (
  userId: string,
  job: string,
  characters: Character[]
): Promise<string> => {
  const batchId = randomUUID()
  const now = Date.now()
  const { sudoSupabase } = await import('@/supabase.js')

  const account = await loadAccountRegistrations(sudoSupabase, userId)
  const corporationById = new Map<string, number | null>(account.map((r) => [r.id, r.corporationId]))
  const wanted = characters.map((c) => ({
    batch_id: batchId,
    user_id: userId,
    job,
    registration_id: c.id,
    character_name: c.name,
    key: keyFor(job, c.id, corporationById),
  }))
  const { kept, skipped } = coalesce(wanted, await loadRecentTasks(sudoSupabase, userId, corporationById, now), now)
  if (skipped.length > 0) {
    console.log(`[dispatchJobForCharacters] ${skipped.length} ${job} task(s) already covered by a recent run`)
  }
  if (kept.length === 0) return batchId

  const { data: inserted, error } = await sudoSupabase
    .from('refresh_task')
    .insert(kept.map(({ key: _key, ...task }) => task))
    .select('id, registration_id')
  if (error) throw error

  const started = await Promise.all(
    (inserted ?? []).map((t) => startJobWorkflow(job, { registrationIds: [t.registration_id], taskId: t.id }))
  )
  console.log(`[dispatchJobForCharacters] started ${started.length} ${job} runs`)

  return batchId
}

// One cell of the /jobs page: insert a single refresh_task row
// and start its one workflow run. `character` is null for the account-wide
// jobs. For a corp-scoped job the target carries every scoped character in the
// representative character's corporation — the same grouping dispatchRefresh
// sends — so forEachCorporation can fall back through them if the
// representative lacks the in-game role the corp endpoint requires.
// Answers 'covered' when a recent run of the same work stood in for it.
export const dispatchSingleJob = async (
  userId: string,
  job: string,
  character: Character | null
): Promise<'started' | 'covered'> => {
  // Imported lazily for the same build-time reason as dispatchRefresh above.
  const { sudoSupabase, groupRegistrationIdsByCorporation } = await import('@/supabase.js')

  const registrationIdsForTarget = async (): Promise<string[] | undefined> => {
    if (!character) return undefined
    const corpJob = PER_CORPORATION_JOBS.find((j) => j.job === job)
    if (!corpJob) return [character.id]
    const { data: registration, error } = await sudoSupabase
      .from('registration')
      .select('corporation_id')
      .eq('id', character.id)
      .maybeSingle()
    if (error) throw error
    const corporationId = registration?.corporation_id
    if (corporationId == null) return [character.id]
    const scope = await corpJob.loadScope()
    const { byCorp } = await groupRegistrationIdsByCorporation([scope])
    return byCorp.get(corporationId) ?? [character.id]
  }
  const registrationIds = await registrationIdsForTarget()

  // The same coalescing as a full refresh: a cell pressed twice inside ten
  // minutes, or while its run is still going, starts nothing the second time.
  const now = Date.now()
  const account = await loadAccountRegistrations(sudoSupabase, userId)
  const corporationById = new Map<string, number | null>(account.map((r) => [r.id, r.corporationId]))
  const key = keyFor(job, character?.id ?? null, corporationById)
  const { kept } = coalesce([{ key }], await loadRecentTasks(sudoSupabase, userId, corporationById, now), now)
  if (kept.length === 0) {
    console.log(`[dispatchSingleJob] ${job} for ${character?.name ?? 'account'} already covered by a recent run`)
    return 'covered'
  }

  const { data: inserted, error } = await sudoSupabase
    .from('refresh_task')
    .insert({
      batch_id: randomUUID(),
      user_id: userId,
      job,
      registration_id: character?.id ?? null,
      character_name: character?.name ?? null,
    })
    .select('id')
    .single()
  if (error) throw error

  const run = await startJobWorkflow(job, { registrationIds, taskId: inserted.id })
  console.log(
    `[dispatchSingleJob] started ${job} for ${character?.name ?? 'account'} taskId=${inserted.id} run=${run.runId}`
  )
  return 'started'
}

// The refresh button of an industry project page, and of the freelance cell
// of /account/registrations (refreshCell): pull the freelance jobs of
// the project's corporation now. One task for the corporation, coalesced like
// every on-demand job (pressed twice inside ten minutes, or while a run is
// going, starts nothing). The target names the corporation and carries every
// character there whose token has the freelance scope, on any account, so
// forEachCorporation can fall back through them; with none, the run reads
// the public listing. The task row needs a character of the caller's in the
// corporation to stand for it. Uses the service role, so the caller must
// already have checked that `userId` owns an open project of this
// corporation.
export type FreelanceDispatch = 'started' | 'covered' | 'no-character'

export const dispatchFreelanceJobs = async (userId: string, corporationId: number): Promise<FreelanceDispatch> => {
  const { sudoSupabase, groupRegistrationIdsByCorporation } = await import('@/supabase.js')
  const now = Date.now()

  const { data: members, error: membersError } = await sudoSupabase
    .from('registration')
    .select('id, name')
    .eq('user_id', userId)
    .eq('corporation_id', corporationId)
    .order('name')
    .limit(1)
  if (membersError) throw membersError
  const representative = (members ?? [])[0] as { id: string; name: string | null } | undefined
  if (!representative) return 'no-character'

  const account = await loadAccountRegistrations(sudoSupabase, userId)
  const corporationById = new Map<string, number | null>(account.map((r) => [r.id, r.corporationId]))
  const key = keyFor(FREELANCE_JOB, representative.id, corporationById)
  const { kept } = coalesce([{ key }], await loadRecentTasks(sudoSupabase, userId, corporationById, now), now)
  if (kept.length === 0) return 'covered'

  const { SCOPE } = await import('@/jobs/corpFreelanceJobs.js')
  const { byCorp } = await groupRegistrationIdsByCorporation([SCOPE])
  const scoped = [...byCorp].find(([id]) => Number(id) === corporationId)?.[1] ?? []

  const { data: inserted, error } = await sudoSupabase
    .from('refresh_task')
    .insert({
      batch_id: randomUUID(),
      user_id: userId,
      job: FREELANCE_JOB,
      registration_id: representative.id,
      character_name: representative.name,
    })
    .select('id')
    .single()
  if (error) throw error

  const run = await startJobWorkflow(FREELANCE_JOB, {
    corporationId,
    userId,
    registrationIds: scoped as string[],
    taskId: inserted.id,
  })
  console.log(`[dispatchFreelanceJobs] started corp ${corporationId} taskId=${inserted.id} run=${run.runId}`)
  return 'started'
}
