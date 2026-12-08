// corp-freelance-jobs: the freelance jobs of a corporation and who delivered
// what to each (docs/industry-project/design.md section 4), for the industry
// projects at /industry/project.
//
//   GET /corporations/{id}/freelance-jobs                    → corp_freelance_job
//   GET /freelance-jobs/{job_id}                             → its detail columns
//   GET /corporations/{id}/freelance-jobs/{job_id}/participants
//                                                → corp_freelance_job_participant
//
// One pull per corporation, with the token of a character that holds the
// Project Manager or Director role (forEachCorporation: a refusal for the role
// is a skip, and the next character of the group gets a turn). When no
// character could pull the corporation, the PUBLIC listing is read with no
// token: public jobs and their progress, no ACL-protected job and no
// participant. The project page then shows progress with no names.
//
// The job runs only for corporations that have an open project (the workflow
// decides that), and writes only what changed: a job row when its listing row
// moved, a detail when the job changed since the stored detail, a participant
// when the delivered count, the state or the name changed. Nothing is deleted.
// A new progress of a job also writes one row of corp_freelance_job_progress,
// by a trigger on the job table. After the jobs are stored, the new ones are
// linked to the corporation's open projects.
//
// The two corporation routes share one ESI rate limit of 300 tokens per 15
// minutes for each character (a good answer costs 2), so a run spends at most
// MANAGER_CALL_BUDGET calls on them. What does not fit waits for the next
// run, active jobs first.

import { randomInt } from 'node:crypto'

import { filter, forEach, indexBy, map, prop, reduce, splitEvery, uniq, unnest } from 'ramda'

import {
  characterAffiliations,
  corpFreelanceJobParticipants,
  corpFreelanceJobs,
  FREELANCE_PAGE_LIMIT,
  freelanceJob,
  publicFreelanceJobs,
} from '../esi.js'
import { resolveMissingNames } from '../resolveNames.js'
import { groupRegistrationIdsByCorporation, recordHeartbeat, sudoSupabase } from '../supabase.js'
import {
  affiliationRows,
  changedParticipants,
  detailFields,
  lastById,
  listingChanged,
  listingFields,
  needsDetail,
  needsParticipants,
  nextCursor,
  planFetches,
  pullUnits,
  staleAffiliations,
} from './freelanceJobFields.js'
import { cli, forEachCorporation, forEachSequential } from './lib.js'
import { recordProjectStock } from './projectStock.js'
import { ranRecently } from './ranRecently.js'

const TAG = 'corp-freelance-jobs'
export const SCOPE = 'esi-corporations.read_freelance_jobs.v1'

// Calls to the two corporation routes in one run for one corporation. The
// job is scheduled every 5 minutes, so a quarter of an hour has three
// scheduled runs, and one more when the refresh button is pressed: four runs
// of 36 calls are 288 of the 300 tokens.
const MANAGER_CALL_BUDGET = 36

// The window of the five-minute rule for this job (ranRecently.js). The job
// is scheduled every 5 minutes, and a scheduled run starts a little less than
// 5 minutes after the end of the run before it. With the usual window each
// second run stops cold, and the pull is every 10 minutes. With 3 minutes a
// scheduled run always goes, and a refresh pressed just after a pull still
// does not ask ESI again.
const RECENT_RUN_MS = 3 * 60 * 1000
// Pages of the public listing in one run for one corporation.
const MAX_PUBLIC_PAGES = 100
// Details read in one run for one corporation. The detail route is in the
// public group (12,000 tokens per 15 minutes); the cap only bounds the first
// run for a corporation with a long history.
const MAX_DETAIL_FETCHES = 100
const UPSERT_CHUNK = 500
const READ_PAGE = 1000
// Ids in one `in` filter, and characters in one affiliation call (ESI takes
// 1000).
const IN_CHUNK = 200
const AFFILIATION_BATCH = 1000

// Drain a cursor listing from its start: `fetchPage(after)` answers one page,
// `pick` takes the rows out of it. Tail-recursive, one page per step. Answers
// the rows, the count of calls made, and `whole`: false when the listing was
// cut at `maxPages` with more to read.
const drain = async (fetchPage, pick, maxPages, after = '0', rows = [], pages = 1) => {
  const json = await fetchPage(after)
  const page = pick(json) ?? []
  forEach((row) => rows.push(row), page)
  const next = nextCursor({ count: page.length, limit: FREELANCE_PAGE_LIMIT, cursor: json?.cursor, after })
  if (next === null) return { rows, pages, whole: true }
  if (pages >= maxPages) return { rows, pages, whole: false }
  return drain(fetchPage, pick, maxPages, next, rows, pages + 1)
}

// Every stored row a query matches, past PostgREST's row cap. `page(from, to)`
// answers one range of the query, in a fixed order.
const readAll = async (page, from = 0, acc = []) => {
  const { data, error } = await page(from, from + READ_PAGE - 1)
  if (error) throw error
  forEach((row) => acc.push(row), data ?? [])
  return (data ?? []).length < READ_PAGE ? acc : readAll(page, from + READ_PAGE, acc)
}

const storedJobs = (corporation_id) =>
  readAll((from, to) =>
    sudoSupabase
      .from('corp_freelance_job')
      .select('job_id, state, progress_current, last_modified, detail_modified, participants_modified')
      .eq('corporation_id', corporation_id)
      .order('job_id')
      .range(from, to)
  )

const storedParticipants = (job_id) =>
  readAll((from, to) =>
    sudoSupabase
      .from('corp_freelance_job_participant')
      .select('character_id, name, state, contributed')
      .eq('job_id', job_id)
      .order('character_id')
      .range(from, to)
  )

const upsertChunks = (table, onConflict, rows) =>
  forEachSequential(splitEvery(UPSERT_CHUNK, rows), async (chunk) => {
    const { error } = await sudoSupabase.from(table).upsert(chunk, { onConflict })
    if (error) throw error
  })

const stampJob = async (job_id, columns) => {
  const { error } = await sudoSupabase.from('corp_freelance_job').update(columns).eq('job_id', job_id)
  if (error) throw error
}

// ESI says the job cannot be read with this token, or is gone. It will not
// become readable, so the row is stamped and not asked about again until the
// job changes.
const isUnreadable = (e) => e?.status === 403 || e?.status === 404

// Write the listing rows that changed. Only the listing columns are in the
// payload, so the detail columns of a stored row stay.
const writeListing = async (corporation_id, storedById, listed, observedAt) => {
  const changed = filter((job) => listingChanged(storedById[job.id], job), listed)
  await upsertChunks('corp_freelance_job', 'job_id', map(listingFields(corporation_id, observedAt), changed))
  return changed.length
}

const NO_DETAILS = { read: 0, unreadable: 0, failed: 0 }

// Read the detail of each job that changed since the detail we hold. One
// failed job does not stop the others; it is asked about again next run.
const syncDetails = ({ access_token, storedById, listed, ctx }) =>
  reduce(
    (settled, job) =>
      settled.then(async (counts) => {
        try {
          const detail = await freelanceJob(job.id, access_token)
          await stampJob(job.id, detailFields(detail, job.last_modified))
          return { ...counts, read: counts.read + 1 }
        } catch (e) {
          if (isUnreadable(e)) {
            await stampJob(job.id, { detail_modified: job.last_modified }).catch(() => {})
            return { ...counts, unreadable: counts.unreadable + 1 }
          }
          console.error(`[${TAG}] ${ctx}: job ${job.id} detail FAILED message=${e?.message}`)
          return { ...counts, failed: counts.failed + 1 }
        }
      }),
    Promise.resolve(NO_DETAILS),
    planFetches(needsDetail, storedById, listed, MAX_DETAIL_FETCHES)
  )

// The participants of one job: read, compared with the stored rows, and the
// changed ones written. Answers the calls made, the rows written, and whether
// the list was read whole. The job is stamped only when it was, and only
// after the rows committed.
const syncJobParticipants = async ({ access_token, corporation_id, job, maxPages }) => {
  const { rows, pages, whole } = await drain(
    (after) => corpFreelanceJobParticipants(access_token, corporation_id, job.id, after),
    prop('participants'),
    maxPages
  )
  const observedAt = new Date().toISOString()
  const storedByCharacter = indexBy(prop('character_id'), await storedParticipants(job.id))
  const changed = changedParticipants({ job_id: job.id, corporation_id, observedAt }, storedByCharacter, rows)
  await upsertChunks('corp_freelance_job_participant', 'job_id,character_id', changed)
  if (whole) await stampJob(job.id, { participants_modified: job.last_modified })
  return { pages, written: changed.length, whole }
}

const NO_PARTICIPANTS = { read: 0, written: 0, waiting: 0, failed: 0 }

// Read the participants of each active job, and of each finished job that
// changed since its participants were read, while the call budget lasts. The
// jobs go in order, each after the one before, and the budget that is left
// goes from one to the next.
const syncParticipants = ({ access_token, corporation_id, storedById, listed, budget, ctx }) =>
  reduce(
    (settled, job) =>
      settled.then(async ({ left, counts }) => {
        if (left <= 0) return { left, counts: { ...counts, waiting: counts.waiting + 1 } }
        try {
          const { pages, written, whole } = await syncJobParticipants({
            access_token,
            corporation_id,
            job,
            maxPages: left,
          })
          return {
            left: left - pages,
            counts: {
              ...counts,
              read: counts.read + Number(whole),
              waiting: counts.waiting + Number(!whole),
              written: counts.written + written,
            },
          }
        } catch (e) {
          if (isUnreadable(e)) {
            await stampJob(job.id, { participants_modified: job.last_modified }).catch(() => {})
            return { left: left - 1, counts }
          }
          console.error(`[${TAG}] ${ctx}: job ${job.id} participants FAILED message=${e?.message}`)
          return { left: left - 1, counts: { ...counts, failed: counts.failed + 1 } }
        }
      }),
    Promise.resolve({ left: budget, counts: NO_PARTICIPANTS }),
    planFetches(needsParticipants, storedById, listed, listed.length)
  ).then(prop('counts'))

const participantCharacterIds = async (corporation_id) =>
  uniq(
    map(
      (row) => Number(row.character_id),
      await readAll((from, to) =>
        sudoSupabase
          .from('corp_freelance_job_participant')
          .select('character_id')
          .eq('corporation_id', corporation_id)
          .order('job_id')
          .order('character_id')
          .range(from, to)
      )
    )
  )

const storedAffiliations = async (characterIds) =>
  unnest(
    await Promise.all(
      map(
        async (chunk) => {
          const { data, error } = await sudoSupabase
            .from('character_affiliation')
            .select('character_id, corporation_id, resolved_at')
            .in('character_id', chunk)
          if (error) throw error
          return data ?? []
        },
        splitEvery(IN_CHUNK, characterIds)
      )
    )
  )

// One batch after the other; a batch that ESI refuses adds nothing, and the
// next run asks again.
const fetchAffiliations = (characterIds, ctx) =>
  reduce(
    (soFar, batch) =>
      soFar.then(async (acc) => {
        try {
          return [...acc, ...(await characterAffiliations(batch))]
        } catch (e) {
          console.warn(`[${TAG}] ${ctx}: affiliations of ${batch.length} pilot(s) FAILED message=${e?.message}`)
          return acc
        }
      }),
    Promise.resolve([]),
    splitEvery(AFFILIATION_BATCH, characterIds)
  )

// The corporation of each pilot of the corporation's jobs, for the
// contributors of a project (the owner's rule, 2026-12-08). The participants
// answer names the pilot and no corporation, so the public affiliation route
// gives it: only for a pilot whose row is absent or a day old, so most runs
// make no call. Then the names of those corporations that the name cache
// does not hold. Best-effort: a pull that stored its jobs is a good pull.
const recordAffiliations = async (corporation_id, ctx) => {
  try {
    const characterIds = await participantCharacterIds(corporation_id)
    if (characterIds.length === 0) return
    const stored = await storedAffiliations(characterIds)
    const stale = staleAffiliations(characterIds, stored, Date.now())
    const rows = affiliationRows(await fetchAffiliations(stale, ctx), new Date().toISOString())
    await upsertChunks('character_affiliation', 'character_id', rows)
    const named = await resolveMissingNames(map(prop('corporation_id'), [...stored, ...rows]))
    if (rows.length > 0 || named > 0)
      console.log(`[${TAG}] ${ctx}: ${rows.length} pilot affiliation(s) read, ${named} corporation name(s) learned`)
  } catch (e) {
    console.error(`[${TAG}] ${ctx}: pilot affiliations FAILED message=${e?.message}`)
  }
}

// Link the corporation's new jobs to its open projects (industry_project_
// autobind, design section 5). Best-effort: a pull that stored its jobs is a
// good pull, and the next one tries the links again. Then the delivered
// units that this pull stored get a stack of the corporation's stock, where
// the last asset pull saw one (design section 10, "Stock").
const autobind = async (corporation_id, ctx) => {
  const { data, error } = await sudoSupabase.rpc('industry_project_autobind', { p_corporation_id: corporation_id })
  if (error) console.error(`[${TAG}] ${ctx}: autobind FAILED message=${error.message}`)
  else if (Number(data) > 0) console.log(`[${TAG}] ${ctx}: ${data} job(s) linked to a project`)
  await recordProjectStock(TAG, { corporation_id })
}

// One corporation, with the token of a manager. The listing is not caught: a
// refusal for the role must reach forEachCorporation, which records the skip.
const pullAsManager = async ({ access_token, corporation_id, ctx }) => {
  const { rows, pages, whole } = await drain(
    (after) => corpFreelanceJobs(access_token, corporation_id, after),
    prop('freelance_jobs'),
    MANAGER_CALL_BUDGET
  )
  if (!whole)
    console.warn(`[${TAG}] ${ctx}: the listing was cut at ${pages} pages; the jobs that changed last are not in it`)
  const listed = lastById(rows)
  const observedAt = new Date().toISOString()
  const storedById = indexBy(prop('job_id'), await storedJobs(corporation_id))
  const written = await writeListing(corporation_id, storedById, listed, observedAt)
  const details = await syncDetails({ access_token, storedById, listed, ctx })
  const participants = await syncParticipants({
    access_token,
    corporation_id,
    storedById,
    listed,
    budget: MANAGER_CALL_BUDGET - pages,
    ctx,
  })
  console.log(
    `[${TAG}] ${ctx}: corp ${corporation_id} ${listed.length} jobs in ${pages} page(s), ${written} written; ` +
      `details ${details.read} read, ${details.unreadable} unreadable, ${details.failed} failed; ` +
      `participants of ${participants.read} jobs read, ${participants.written} rows written, ` +
      `${participants.waiting} jobs wait for the next run, ${participants.failed} failed`
  )
  await autobind(corporation_id, ctx)
  await recordAffiliations(corporation_id, ctx)
}

// One corporation, with no token: its public jobs and their details.
const pullPublic = async (corporation_id) => {
  const ctx = `corp=${corporation_id} (public)`
  const { rows, pages, whole } = await drain(
    (after) => publicFreelanceJobs(corporation_id, after),
    prop('freelance_jobs'),
    MAX_PUBLIC_PAGES
  )
  if (!whole)
    console.warn(`[${TAG}] ${ctx}: the listing was cut at ${pages} pages; the jobs that changed last are not in it`)
  const listed = lastById(rows)
  const observedAt = new Date().toISOString()
  const storedById = indexBy(prop('job_id'), await storedJobs(corporation_id))
  const written = await writeListing(corporation_id, storedById, listed, observedAt)
  const details = await syncDetails({ storedById, listed, ctx })
  console.log(
    `[${TAG}] ${ctx}: ${listed.length} public jobs in ${pages} page(s), ${written} written; ` +
      `details ${details.read} read, ${details.unreadable} unreadable, ${details.failed} failed`
  )
  await autobind(corporation_id, ctx)
}

// The public pull with its own heartbeat pair. The row names the corporation
// and no character, which is how a reader tells it from a manager's pull.
// `userId` (the owner of the corporation's oldest open project) keeps the row
// out of the rows that every signed-in account reads.
const runPublic = async (corporationId, userId) => {
  if (await ranRecently(TAG, { corporationId }, RECENT_RUN_MS)) {
    console.log(`[${TAG}] corp ${corporationId} ran within the last ${RECENT_RUN_MS / 60000} minutes, not again`)
    return { ran: 0, skippedRecent: 1 }
  }
  const runId = randomInt(1, 2 ** 48)
  const owner = { runId, corporationId, userId: userId ?? null }
  await recordHeartbeat(TAG, 'start', owner)
  try {
    await pullPublic(corporationId)
    await recordHeartbeat(TAG, 'end', { ...owner, ok: true })
    return { ran: 1, skippedRecent: 0 }
  } catch (e) {
    await recordHeartbeat(TAG, 'end', { ...owner, ok: false, error: e?.message ?? e })
    throw e
  }
}

const NOTHING = { ran: 0, skippedRecent: 0, seenCorps: new Set() }

const pulled = (summary, corporationId) => map(Number, [...summary.seenCorps]).includes(Number(corporationId))

// Pull one corporation: with the token of each of `registrationIds` in turn
// until one holds the role, then, if none did, the public listing.
// `corporationId` is the corporation the caller means; the manager pull reads
// whichever corporation ESI says the character is in now, so a character that
// moved does not pull its old corporation with a token that cannot.
//
// With no corporationId (the CLI) it runs every character that holds the
// scope, and no public pull.
export const runCorpFreelanceJobs = async ({ corporationId, registrationIds, userId } = {}) => {
  const asManager =
    corporationId == null || (registrationIds ?? []).length > 0
      ? await forEachCorporation(TAG, { scope: SCOPE, registrationIds, recentRunMs: RECENT_RUN_MS }, pullAsManager)
      : NOTHING
  if (corporationId == null || pulled(asManager, corporationId)) return asManager
  const asPublic = await runPublic(corporationId, userId)
  return { ran: asManager.ran + asPublic.ran, skippedRecent: asManager.skippedRecent + asPublic.skippedRecent }
}

// The units of a scheduled run: one per corporation with an open project
// (pullUnits). Read by the workflow's first step.
export const enumerateFreelanceCorporations = async () => {
  const { data, error } = await sudoSupabase
    .from('industry_project')
    .select('corporation_id, user_id')
    .eq('status', 'open')
    .not('corporation_id', 'is', null)
    .order('created_at')
  if (error) throw error
  const { byCorp } = await groupRegistrationIdsByCorporation([SCOPE])
  return pullUnits(data ?? [], new Map(map(([id, ids]) => [Number(id), ids], [...byCorp])))
}

cli(import.meta.url, TAG, runCorpFreelanceJobs)
