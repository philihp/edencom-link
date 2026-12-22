// The pure rules of MCP refresh_jobs (refreshTools.ts): which runs one call
// asks for, and which of them the caller may ask for. No I/O and no import of
// the job registry (it reads vercel.json, which the test runner does not
// load), so the caller passes the catalog in. Tested in
// test/mcpRefreshQuery.test.ts.
//
// The rules are the ones of the per-cell refresh buttons of
// /account/registrations (refreshCell in src/app/jobs/actions.ts):
//   * a character job runs once for each named character;
//   * a corporation job runs once for each corporation, named by one of the
//     caller's characters in it, never once for each character (two runs of
//     one corporation race a reconcile);
//   * corp-freelance-jobs runs only for a corporation with an open industry
//     project of the caller's;
//   * a shared job runs only for a Chancellor;
//   * a job the page has no button for runs only on its schedule.
// What stops a caller from running too much is not here: each run goes
// through dispatchSingleJob, which starts nothing that a run of the same work
// in flight, or ended in the last 10 minutes, already covers
// (refreshCoalesce.ts), and each job then skips work that ended ok in the
// last 5 minutes (src/jobs/ranRecently.js). MAX_RUNS caps one call.
import { filter, map, sortBy, toLower, uniqBy } from 'ramda'

export type Kickable = 'always' | 'chancellor' | 'project' | 'never'
export type Section = 'character' | 'corporation' | 'universe'

export type CatalogEntry = { job: string; section: Section; kickable: Kickable }

export type Registration = { id: string; name: string | null; corporationId: number | null }

export type Run = {
  job: string
  section: Section
  // The character the run is for, or the one that stands for its
  // corporation; null for a shared job.
  registrationId: string | null
  characterName: string | null
  corporationId: number | null
}

export type Refusal = { job: string; character?: string; reason: string }

export type RefreshPlan = { ok: true; runs: Run[]; refused: Refusal[] } | { ok: false; message: string }

export type RefreshContext = {
  catalog: readonly CatalogEntry[]
  registrations: readonly Registration[]
  chancellor: boolean
  openProjectCorporations: ReadonlySet<number>
}

// The most runs one call starts. 12 character jobs for 4 characters is 48.
export const MAX_RUNS = 60

// The jobs a caller may name: every job with a refresh button for someone.
export const refreshableJobs = (catalog: readonly CatalogEntry[]): string[] =>
  map(
    (e: CatalogEntry) => e.job,
    filter((e: CatalogEntry) => e.kickable !== 'never', [...catalog])
  )

const nameOf = (r: Registration): string => r.name ?? r.id

// The characters a call names, by exact name (case ignored), or all of them.
const pickCharacters = (
  names: readonly string[] | undefined,
  registrations: readonly Registration[]
): { ok: true; picked: Registration[] } | { ok: false; message: string } => {
  const sorted = sortBy((r) => toLower(nameOf(r)), [...registrations])
  if (!names || names.length === 0) return { ok: true, picked: sorted }
  const wanted = map((n) => toLower(n.trim()), names)
  const unknown = filter((n) => !sorted.some((r) => toLower(nameOf(r)) === toLower(n.trim())), names)
  if (unknown.length > 0) {
    return {
      ok: false,
      message: `Not a character of yours: ${unknown.join(', ')}. Your characters: ${map(nameOf, sorted).join(', ')}.`,
    }
  }
  return { ok: true, picked: filter((r) => wanted.includes(toLower(nameOf(r))), sorted) }
}

const characterRuns = (entry: CatalogEntry, picked: readonly Registration[]): Run[] =>
  map(
    (r) => ({
      job: entry.job,
      section: entry.section,
      registrationId: r.id,
      characterName: r.name,
      corporationId: r.corporationId,
    }),
    picked
  )

// One run for each corporation of the picked characters, named by the first
// of them in it (by name).
const corporationRuns = (
  entry: CatalogEntry,
  picked: readonly Registration[],
  ctx: RefreshContext
): { runs: Run[]; refused: Refusal[] } => {
  const withCorp = filter((r) => r.corporationId != null, picked)
  const noCorp = filter((r) => r.corporationId == null, picked)
  const representatives = uniqBy((r) => r.corporationId, withCorp)
  const allowed =
    entry.kickable === 'project'
      ? filter((r) => ctx.openProjectCorporations.has(r.corporationId as number), representatives)
      : representatives
  const notAllowed = filter((r) => !allowed.includes(r), representatives)
  return {
    runs: characterRuns(entry, allowed),
    refused: [
      ...map(
        (r) => ({ job: entry.job, character: nameOf(r), reason: 'the corporation of this character is not known yet' }),
        noCorp
      ),
      ...map(
        (r) => ({
          job: entry.job,
          character: nameOf(r),
          reason: 'runs only for a corporation with an open industry project of yours',
        }),
        notAllowed
      ),
    ],
  }
}

const sharedRun = (entry: CatalogEntry, ctx: RefreshContext): { runs: Run[]; refused: Refusal[] } =>
  ctx.chancellor
    ? {
        runs: [
          { job: entry.job, section: entry.section, registrationId: null, characterName: null, corporationId: null },
        ],
        refused: [],
      }
    : { runs: [], refused: [{ job: entry.job, reason: 'a shared job; only an admin can run it now' }] }

export const planRefresh = (
  args: { jobs: readonly string[]; characters?: readonly string[] },
  ctx: RefreshContext
): RefreshPlan => {
  const jobs = [...new Set(map((j) => j.trim(), args.jobs))]
  if (jobs.length === 0) return { ok: false, message: 'Name at least one job.' }
  const unknown = filter((j) => !ctx.catalog.some((e) => e.job === j), jobs)
  if (unknown.length > 0) {
    return {
      ok: false,
      message: `Not a job: ${unknown.join(', ')}. Jobs you can name: ${refreshableJobs(ctx.catalog).join(', ')}.`,
    }
  }
  const picks = pickCharacters(args.characters, ctx.registrations)
  if (!picks.ok) return picks
  if (picks.picked.length === 0 && jobs.some((j) => ctx.catalog.find((e) => e.job === j)?.section !== 'universe')) {
    return { ok: false, message: 'You have no characters registered.' }
  }

  const parts = map((job) => {
    const entry = ctx.catalog.find((e) => e.job === job) as CatalogEntry
    if (entry.kickable === 'never') {
      return { runs: [], refused: [{ job, reason: 'runs only on its schedule' }] }
    }
    if (entry.section === 'universe') return sharedRun(entry, ctx)
    if (entry.section === 'corporation') return corporationRuns(entry, picks.picked, ctx)
    return { runs: characterRuns(entry, picks.picked), refused: [] }
  }, jobs)

  const runs = parts.flatMap((p) => p.runs)
  const refused = parts.flatMap((p) => p.refused)
  if (runs.length > MAX_RUNS) {
    return {
      ok: false,
      message: `That is ${runs.length} runs; one call starts at most ${MAX_RUNS}. Name fewer jobs or characters.`,
    }
  }
  return { ok: true, runs, refused }
}
