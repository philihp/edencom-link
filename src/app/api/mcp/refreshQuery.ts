// The pure rules of MCP refresh_job (refreshTools.ts): which one run a call
// asks for, and whether the caller may ask for it. No I/O and no import of the
// job registry (it reads vercel.json, which the test runner does not load), so
// the caller passes the catalog in. Tested in test/mcpRefreshQuery.test.ts.
//
// One call is one job for one character, never a list and never "all": the
// owner's rule (2026-12-22) is that refreshing everything must not be easy.
// The rules are the ones of the per-cell refresh buttons of
// /account/registrations (refreshCell in src/app/jobs/actions.ts):
//   * a character job runs for the named character;
//   * a corporation job runs for the corporation of the named character;
//   * corp-freelance-jobs runs only for a corporation with an open industry
//     project of the caller's;
//   * a shared job takes no character and runs only for a Chancellor;
//   * a job the page has no button for runs only on its schedule.
// What stops a caller from running the same work again and again is not here:
// the run goes through dispatchSingleJob, which starts nothing that a run of
// the same work in flight, or ended in the last 10 minutes, already covers
// (refreshCoalesce.ts), and the job then skips work that ended ok in the last
// 5 minutes (src/jobs/ranRecently.js).
import { filter, map, sortBy, toLower } from 'ramda'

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

export type RefreshPlan = { ok: true; run: Run } | { ok: false; message: string }

export type RefreshContext = {
  catalog: readonly CatalogEntry[]
  registrations: readonly Registration[]
  chancellor: boolean
  openProjectCorporations: ReadonlySet<number>
}

// The jobs a caller may name: every job with a refresh button for someone.
export const refreshableJobs = (catalog: readonly CatalogEntry[]): string[] =>
  map(
    (e: CatalogEntry) => e.job,
    filter((e: CatalogEntry) => e.kickable !== 'never', [...catalog])
  )

const nameOf = (r: Registration): string => r.name ?? r.id

const characterList = (registrations: readonly Registration[]): string =>
  map(
    nameOf,
    sortBy((r: Registration) => toLower(nameOf(r)), [...registrations])
  ).join(', ')

export const planRefresh = (args: { job: string; character?: string }, ctx: RefreshContext): RefreshPlan => {
  const job = args.job.trim()
  const entry = ctx.catalog.find((e) => e.job === job)
  if (!entry || entry.kickable === 'never') {
    return {
      ok: false,
      message: `${job} cannot be refreshed on demand. Jobs you can name: ${refreshableJobs(ctx.catalog).join(', ')}.`,
    }
  }

  const named = (args.character ?? '').trim()
  if (entry.section === 'universe') {
    if (named !== '') return { ok: false, message: `${job} is a shared job; name no character.` }
    if (!ctx.chancellor) return { ok: false, message: `${job} is a shared job; only an admin can run it now.` }
    return {
      ok: true,
      run: { job, section: entry.section, registrationId: null, characterName: null, corporationId: null },
    }
  }

  if (named === '') {
    return {
      ok: false,
      message: `Name the one character to refresh ${job} for. Your characters: ${characterList(ctx.registrations)}.`,
    }
  }
  const registration = ctx.registrations.find((r) => toLower(nameOf(r)) === toLower(named))
  if (!registration) {
    return {
      ok: false,
      message: `Not a character of yours: ${named}. Your characters: ${characterList(ctx.registrations)}.`,
    }
  }
  const run: Run = {
    job,
    section: entry.section,
    registrationId: registration.id,
    characterName: registration.name,
    corporationId: registration.corporationId,
  }
  if (entry.section === 'character') return { ok: true, run }

  if (registration.corporationId == null) {
    return { ok: false, message: `The corporation of ${nameOf(registration)} is not known yet.` }
  }
  if (entry.kickable === 'project' && !ctx.openProjectCorporations.has(registration.corporationId)) {
    return {
      ok: false,
      message: `${job} runs only for a corporation with an open industry project of yours; the corporation of ${nameOf(registration)} has none.`,
    }
  }
  return { ok: true, run }
}
