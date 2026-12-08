// The job catalog behind /jobs (docs/jobs-page.md): what each extract job is
// called, which section it belongs to, whether the page may kick it, and — read
// straight out of vercel.json — when it runs next.
//
// The schedules are NOT restated here. vercel.json's `crons` array is what
// actually schedules these jobs, so it's imported and keyed by job name; a
// schedule change in one place can't drift from the other. A job with no
// vercel.json entry (character-skills, esf-data, sheet-csv, and the individual
// live-state modules) is manual-only and says so.

import vercel from '../../../vercel.json'
import { cronsByJob, firstSlotAfter, nextCronRunOf, nextSlotOf, previousCronRunOf } from './schedule'

export type JobSection = 'character' | 'corporation' | 'universe'

// Whether this page offers a refresh button for the job:
//   always     — anyone may kick it for their own characters/corps
//   chancellor — gated on isChancellor() server-side. Every shared-universe job
//                that can be kicked at all is this: those pulls are game-wide,
//                so one account's button spends everyone's rate limit and moves
//                data nobody asked to move. refreshCell re-checks server-side.
//   never      — whole-corp/whole-universe work whose only trigger is the cron
//                (its ?force=1 / CRON_SECRET route stays an operator tool)
export type Kickable = 'always' | 'chancellor' | 'never'

export type JobEntry = {
  job: string
  // Short column label — the job names are named after their ESI endpoints and
  // are too wide to head a table with.
  label: string
  section: JobSection
  kickable: Kickable
  // The ESI OAuth scopes gating this job's pull, matching the SCOPE/SCOPES
  // constant of the job module under src/jobs/ (which can't be imported here —
  // the job modules drag in the cron-side ESI/DB plumbing). One entry for
  // every job but character-status, whose six live-state endpoints each have
  // their own (forEachCharacterAnyScope runs whichever the token carries), and
  // the shared-universe jobs, which pull public data under no grant at all.
  // /registration reads these to fuse grant state into each job cell.
  scopes: readonly string[]
  // A grant that lets this site CHANGE something in game rather than only read
  // it. /account/registrations hides these columns unless the viewer turns on
  // "Show Mutable Grants" (changeColumns.ts).
  changes?: boolean
  // How a multi-scope column's grant is read (matrix.ts columnGrant): 'any'
  // (the default — character-status runs whichever endpoints the token
  // carries) or 'all', for a job that needs every one of its scopes.
  grantRule?: 'any' | 'all'
  // The job runs only where something asks for it (corp-freelance-jobs: only
  // for a corporation with an open industry project). A fire that reached
  // none of the caller's corporations is then not a missed run, so the column
  // never reads "overdue".
  onlyOnNeed?: boolean
}

export const JOBS: readonly JobEntry[] = [
  {
    job: 'character-assets',
    label: 'assets',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-assets.read_assets.v1'],
  },
  {
    job: 'character-blueprints',
    label: 'blueprints',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-characters.read_blueprints.v1'],
  },
  {
    job: 'character-orders',
    label: 'orders',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-markets.read_character_orders.v1'],
  },
  {
    job: 'character-wallet-transactions',
    label: 'transactions',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-wallet.read_character_wallet.v1'],
  },
  {
    job: 'character-wallet-journal',
    label: 'journal',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-wallet.read_character_wallet.v1'],
  },
  // The personal mining ledger (docs/industry-flow/design.md section 3.1).
  {
    job: 'character-mining',
    label: 'mining',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-industry.read_character_mining.v1'],
  },
  {
    job: 'character-contracts',
    label: 'contracts',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-contracts.read_character_contracts.v1'],
  },
  {
    job: 'character-industry-jobs',
    label: 'industry',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-industry.read_character_jobs.v1'],
  },
  {
    job: 'character-mercenary-dens',
    label: 'dens',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-structures.read_character.v1'],
  },
  {
    job: 'character-fittings',
    label: 'fittings',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-fittings.read_fittings.v1'],
  },
  // A copy of the mailbox (docs/eve-mail.md). The job reads on read_mail alone;
  // the column carries send_mail too because its one checkbox grants both.
  {
    job: 'character-mail',
    label: 'mail',
    section: 'character',
    kickable: 'always',
    scopes: ['esi-mail.read_mail.v1', 'esi-mail.send_mail.v1'],
    changes: true,
    grantRule: 'all',
  },
  // Combined live-state pull: wallet, location, implants, clones, ship, skills
  // in one invocation (src/jobs/characterStatus.js).
  {
    job: 'character-status',
    label: 'status',
    section: 'character',
    kickable: 'always',
    scopes: [
      'esi-wallet.read_character_wallet.v1',
      'esi-location.read_location.v1',
      'esi-clones.read_implants.v1',
      'esi-clones.read_clones.v1',
      'esi-location.read_ship_type.v1',
      'esi-skills.read_skills.v1',
    ],
  },

  {
    job: 'corp-assets',
    label: 'assets',
    section: 'corporation',
    kickable: 'always',
    scopes: ['esi-assets.read_corporation_assets.v1'],
  },
  {
    job: 'corp-industry-jobs',
    label: 'industry',
    section: 'corporation',
    kickable: 'always',
    scopes: ['esi-industry.read_corporation_jobs.v1'],
  },
  {
    job: 'corp-wallet-transactions',
    label: 'transactions',
    section: 'corporation',
    kickable: 'always',
    scopes: ['esi-wallet.read_corporation_wallets.v1'],
  },
  {
    job: 'corp-contracts',
    label: 'contracts',
    section: 'corporation',
    kickable: 'always',
    scopes: ['esi-contracts.read_corporation_contracts.v1'],
  },
  // Kickable since the structure-universe work: "refresh my structures" is the
  // lever the /structure page hangs off, and it dispatches this per corporation
  // alongside corp-assets, which carries the rigs (docs/structure-universe/design.md).
  {
    job: 'corp-structures',
    label: 'structures',
    section: 'corporation',
    kickable: 'always',
    scopes: ['esi-corporations.read_structures.v1'],
  },
  // Freelance jobs, for the industry projects (docs/industry-project/design.md
  // section 4). Every 5 minutes, and only for a corporation with an open project; its
  // refresh button is on the project page, not here.
  {
    job: 'corp-freelance-jobs',
    label: 'freelance',
    section: 'corporation',
    kickable: 'never',
    scopes: ['esi-corporations.read_freelance_jobs.v1'],
    onlyOnNeed: true,
  },
  // The two remaining daily whole-corp pulls a per-character fan-out would only
  // ever redo once per character, so they're scheduled-only (see dispatchRefresh.ts).
  {
    job: 'corp-blueprints',
    label: 'blueprints',
    section: 'corporation',
    kickable: 'never',
    scopes: ['esi-corporations.read_blueprints.v1'],
  },
  {
    job: 'corp-wallet-journal',
    label: 'wallet journal',
    section: 'corporation',
    kickable: 'never',
    scopes: ['esi-wallet.read_corporation_wallets.v1'],
  },

  { job: 'sde-mirror', label: 'SDE mirror', section: 'universe', kickable: 'never', scopes: [] },
  // Weekly, not nightly: sde_map_moons is half the mirror's footprint and
  // nothing reads it (src/workflows/sdeDeferred.ts).
  { job: 'sde-moons', label: 'SDE moons', section: 'universe', kickable: 'never', scopes: [] },
  { job: 'universe-names', label: 'names', section: 'universe', kickable: 'chancellor', scopes: [] },
  { job: 'universe-structures', label: 'structures', section: 'universe', kickable: 'never', scopes: [] },
  // Daily public-feed pull (ESI's public structure list + EVE Ref). Names
  // structures no token of ours can reach; see docs/structure-universe/design.md.
  { job: 'structure-directory', label: 'structure directory', section: 'universe', kickable: 'chancellor', scopes: [] },
  { job: 'character-directory', label: 'character directory', section: 'universe', kickable: 'chancellor', scopes: [] },
  { job: 'industry-systems', label: 'industry indexes', section: 'universe', kickable: 'chancellor', scopes: [] },
  // Hourly third-party price feed (appraise.gnf.lt), not ESI. Chancellor-kickable
  // like the other shared-universe pulls: one account's button spends everyone's
  // goodwill with someone else's bandwidth.
  { job: 'market-prices', label: 'market prices', section: 'universe', kickable: 'chancellor', scopes: [] },
  { job: 'market-adjusted-prices', label: 'adjusted prices', section: 'universe', kickable: 'chancellor', scopes: [] },
  // Daily: the wallet-journal gap alarm (ledger stage 1, docs/ledger/stage-1.md).
  // Never on demand: its row budget is sized for one run a day.
  { job: 'ledger-check', label: 'ledger check', section: 'universe', kickable: 'never', scopes: [] },
  // Hourly Jita sell books of reaction gas, raw and compressed, for the MCP
  // gas_purchase_plan tool. Public ESI, no tokens.
  { job: 'market-depth', label: 'gas order books', section: 'universe', kickable: 'chancellor', scopes: [] },
  // Every 15 minutes: every region's public contracts, and the contracts that
  // dropped out of them. No tokens; docs/public-contracts.md.
  { job: 'public-contracts', label: 'public contracts', section: 'universe', kickable: 'chancellor', scopes: [] },
]

export const jobsInSection = (section: JobSection) => JOBS.filter((entry) => entry.section === section)

// The catalog entry for a job name, or undefined for anything this page doesn't
// list — which is also what makes it unkickable (see ./actions.ts).
export const jobEntry = (job: string): JobEntry | undefined => JOBS.find((entry) => entry.job === job)

// vercel.json's crons keyed by job name (see cronsByJob: a job may have several).
const CRONS_BY_JOB = cronsByJob(vercel.crons)

// The 5-field UTC crons this job is scheduled with, empty when nothing in
// vercel.json triggers it (manual/backfill routes and the CLI only).
export const cronsFor = (job: string): string[] => CRONS_BY_JOB[job] ?? []

export const nextRunFor = (job: string, from: Date = new Date()): Date | null => nextCronRunOf(cronsFor(job), from)

// A per-character job's next scheduled pull of any of these characters — the
// ones whose tokens carry its grant, since the workflow enumerates by scope.
// Their slots, not the cron fire (see slotAfter). With none, nothing of the
// caller's is reached and the fire is all there is to show. The hourly
// den-owners entry counts like any other cron here, as it did before: which
// characters hold a den isn't something this page knows.
export const nextPullFor = (job: string, registrationIds: readonly string[], from: Date = new Date()): Date | null =>
  registrationIds.length === 0 ? nextRunFor(job, from) : nextSlotOf(cronsFor(job), registrationIds, from)

// A run can start a little late and takes time to record its heartbeat, so a
// missed fire is only called out once it's this far past due. Well under the
// tightest cadence of any job listed here (1h, character-mercenary-dens) and
// well over any job's runtime.
const MISSED_GRACE_MINUTES = 30

// Did the last scheduled fire not happen? True when the previous time this cron
// should have run is meaningfully newer than the newest run we can see — the
// silent-cron failure mode that moved these jobs off GitHub Actions in the first
// place. Heuristic, deliberately: for a fan-out job we only see the caller's own
// characters, so this answers "my data missed its pull", not "the cron is down".
//
// A per-character job passes the characters it reaches: its run comes to each
// one only at that character's slot, up to an hour after the fire, so the
// grace runs from the first of their slots. Measured from the fire alone, a
// caller whose characters' slots all fall past the grace read "overdue" for
// up to half an hour after every fire that was going fine.
export const isOverdue = (
  job: string,
  lastRunAt: string | null | undefined,
  from: Date = new Date(),
  registrationIds: readonly string[] = []
): boolean => {
  const previous = previousCronRunOf(cronsFor(job), from)
  if (previous === null) return false
  const reached = firstSlotAfter(registrationIds, previous) ?? previous
  const due = reached.getTime() + MISSED_GRACE_MINUTES * 60_000
  if (due > from.getTime()) return false
  return lastRunAt == null || new Date(lastRunAt).getTime() < previous.getTime()
}
