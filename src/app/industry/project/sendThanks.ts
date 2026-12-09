// The thank-you EVE mail of the industry projects (docs/industry-project/
// design.md section 6, "Thank-you mail"): after each pull of a corporation's
// freelance jobs, and when the owner closes a project, every pilot who
// delivered something to a project of that corporation that no mail covers
// yet gets one: a digest of what is new and of everything so far.
// thanks.ts holds the rules; this file does the reads and queues the mail.
//
// Server-only, on the service role: it runs with no session (a workflow
// step), so every read names the project or the account it is for.
//
// The mail goes through the mail queue (src/app/mail/lib.ts enqueueMail): the
// whole draft is logged in mail_send_log, and the mail-queue-send cron sends
// it within ten minutes. The recipient is always the one character who
// delivered, never a corporation or an alliance. approved_cost is 0: a pilot
// who charges for mail from strangers gets none, and the row says so.
//
// One row of industry_project_thanks for each mail, numbered per pilot and
// project, with what the pilot had delivered at that mail. The row is written
// before the mail is queued, and its request_id is the use-once id of the
// mail, so two runs at one time, or a run that stopped half way, never send a
// mail twice.
import type { SupabaseClient } from '@supabase/supabase-js'
import { chain, filter, map, reduce, sum, uniq } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createServiceClient } from '@/utils/supabase/service'
import { siteOrigin } from '@/utils/siteUrl'

import { callerForUser, isFailure, type Caller } from '../../api/fittings/lib'
import { enqueueMail, sendGrantHeld } from '../../mail/lib'
import { contributorRows, type ContributionJob } from './contributors'
import { corporationLabel, corporationNames, loadLinkedJobs, loadParticipants } from './load'
import { projectPath } from './slug'
import {
  thanksBudget,
  THANKS_INTERVAL_MS,
  newSince,
  owedThanks,
  pickSender,
  THANKS_SOURCE,
  thanksBody,
  thanksSubject,
  type Owed,
  type SenderCandidate,
  type TextLine,
  type ThanksLine,
  type ThanksRow,
} from './thanks'

const TAG = 'industry project thanks'

type ProjectRow = {
  id: string
  user_id: string
  name: string
  slug: string | null
  corporation_id: number | string
  product_type_id: number | string
}

type RegistrationRow = {
  id: string
  character_id: number | string | null
  name: string | null
  corporation_id: number | string | null
}

type LineDb = { type_id: number | string; units: number | string; reward: number | string }

type ThanksDbRow = {
  character_id: number | string
  mail_number: number | string
  request_id: string
  queued_at: string | null
  created_at: string | null
  mail_log_id: number | string | null
  units: number | string
  lines: LineDb[] | null
}

const fromLineDb = (l: LineDb): ThanksLine => ({
  typeId: Number(l.type_id),
  units: Number(l.units),
  reward: Number(l.reward),
})

const toLineDb = (l: ThanksLine): LineDb => ({ type_id: l.typeId, units: l.units, reward: l.reward })

// The columns of a row that say what its mail covers.
const coverage = (covered: readonly ThanksLine[]) => ({
  units: sum(map((l) => l.units, covered)),
  reward: sum(map((l) => l.reward, covered)),
  lines: map(toLineDb, [...covered]),
})

export type ThanksSummary = {
  // Mails put in the queue by this run.
  queued: number
  // Pilots who are owed a mail and wait for the next run (the cap of one run).
  waiting: number
  // Projects with a pilot to thank and no character that can send the mail.
  noSender: number
}

const NOTHING: ThanksSummary = { queued: 0, waiting: 0, noSender: 0 }

const add = (a: ThanksSummary, b: ThanksSummary): ThanksSummary => ({
  queued: a.queued + b.queued,
  waiting: a.waiting + b.waiting,
  noSender: a.noSender + b.noSender,
})

// The projects of a corporation whose owner wants the mail: open ones, and
// closed ones too, since a delivery can come in after the close.
const loadProjects = async (supabase: SupabaseClient, corporationId: number): Promise<ProjectRow[]> => {
  const { data, error } = await supabase
    .from('industry_project')
    .select('id, user_id, name, slug, corporation_id, product_type_id')
    .eq('corporation_id', corporationId)
    .eq('thank_contributors', true)
    .order('created_at')
    .returns<ProjectRow[]>()
  if (error) throw new Error(`projects read failed: ${error.message}`)
  return data ?? []
}

const loadRegistrations = async (supabase: SupabaseClient, userId: string): Promise<RegistrationRow[]> => {
  const { data, error } = await supabase
    .from('registration')
    .select('id, character_id, name, corporation_id')
    .eq('user_id', userId)
    .returns<RegistrationRow[]>()
  if (error) throw new Error(`registrations read failed: ${error.message}`)
  return data ?? []
}

// The mails among these that EVE refused.
const refusedMails = async (supabase: SupabaseClient, logIds: readonly number[]): Promise<Set<number>> => {
  if (logIds.length === 0) return new Set()
  const { data, error } = await supabase
    .from('mail_send_log')
    .select('id')
    .in('id', [...logIds])
    .eq('status', 'error')
    .returns<Array<{ id: number | string }>>()
  if (error) throw new Error(`mail log read failed: ${error.message}`)
  return new Set(map((r) => Number(r.id), data ?? []))
}

const timeOf = (iso: string | null): number | null => {
  const at = iso == null ? NaN : Date.parse(iso)
  return Number.isFinite(at) ? at : null
}

const loadThanks = async (supabase: SupabaseClient, projectId: string): Promise<ThanksRow[]> => {
  const { data, error } = await supabase
    .from('industry_project_thanks')
    .select('character_id, mail_number, request_id, queued_at, created_at, mail_log_id, units, lines')
    .eq('project_id', projectId)
    .returns<ThanksDbRow[]>()
  if (error) throw new Error(`thanks read failed: ${error.message}`)
  const refused = await refusedMails(
    supabase,
    chain((r: ThanksDbRow) => (r.mail_log_id == null ? [] : [Number(r.mail_log_id)]), data ?? [])
  )
  return map(
    (r): ThanksRow => ({
      characterId: Number(r.character_id),
      mailNumber: Number(r.mail_number),
      requestId: r.request_id,
      queued: r.queued_at != null,
      failed: r.mail_log_id != null && refused.has(Number(r.mail_log_id)),
      units: Number(r.units),
      lines: map(fromLineDb, r.lines ?? []),
      at: timeOf(r.queued_at ?? r.created_at),
    }),
    data ?? []
  )
}

// The owner's characters in the corporation, each with whether its token
// holds the send grant.
const senderCandidates = async (
  caller: Caller,
  registrations: readonly RegistrationRow[],
  corporationId: number
): Promise<SenderCandidate[]> =>
  Promise.all(
    map(
      async (r: RegistrationRow): Promise<SenderCandidate> => ({
        registrationId: r.id,
        name: r.name ?? 'a character',
        corporationId: Number(r.corporation_id),
        canSend: await sendGrantHeld(caller, r.id),
      }),
      filter(
        (r: RegistrationRow) => r.corporation_id != null && Number(r.corporation_id) === corporationId,
        [...registrations]
      )
    )
  )

// The row of this mail, written before the mail: its request_id. Null when
// another run wrote the row at the same moment; that run sends the mail.
const claim = async (supabase: SupabaseClient, projectId: string, owed: Owed): Promise<string | null> => {
  if (owed.requestId != null) return owed.requestId
  const { data, error } = await supabase
    .from('industry_project_thanks')
    .insert({
      project_id: projectId,
      character_id: owed.contributor.characterId,
      mail_number: owed.mailNumber,
      name: owed.contributor.name,
      ...coverage(owed.covered),
    })
    .select('request_id')
    .maybeSingle<{ request_id: string }>()
  if (error?.code === '23505') return null
  if (error || !data) throw new Error(`thanks row failed: ${error?.message ?? 'no row'}`)
  return data.request_id
}

// The mail is in the queue. The row gets what the mail covered again: a row
// of the first form of the mail did not record its components.
const markQueued = async (supabase: SupabaseClient, projectId: string, owed: Owed, logId: number | null) => {
  const characterId = owed.contributor.characterId
  const { error } = await supabase
    .from('industry_project_thanks')
    .update({ ...coverage(owed.covered), mail_log_id: logId, queued_at: new Date().toISOString() })
    .eq('project_id', projectId)
    .eq('character_id', characterId)
    .eq('mail_number', owed.mailNumber)
  if (error) console.error(`[${TAG}] row of ${characterId} not marked: ${error.message}`)
}

// The mail of this request id, when an earlier run queued it and stopped
// before it marked the row.
const queuedBefore = async (caller: Caller, requestId: string): Promise<number | null> => {
  const { data } = await caller.supabase
    .from('mail_send_log')
    .select('id')
    .eq('request_id', requestId)
    .eq('user_id', caller.userId)
    .maybeSingle<{ id: number }>()
  return data?.id ?? null
}

type MailContext = {
  supabase: SupabaseClient
  caller: Caller
  sender: SenderCandidate
  project: ProjectRow
  productName: string
  corporationName: string
  names: Readonly<Record<number, string>>
  url: string
}

const textLines = (names: Readonly<Record<number, string>>, lines: readonly ThanksLine[]): TextLine[] =>
  map((l) => ({ units: l.units, name: names[l.typeId] ?? `#${l.typeId}`, reward: l.reward }), [...lines])

// Queue the mail of one pilot. True when a mail went into the queue.
const thankOne = async (context: MailContext, owed: Owed): Promise<boolean> => {
  const { supabase, caller, sender, project } = context
  const { contributor } = owed
  const requestId = await claim(supabase, project.id, owed)
  if (requestId == null) return false

  const outcome = await enqueueMail(
    caller,
    sender.registrationId,
    {
      requestId,
      // The one character who delivered. Never a corporation or an alliance.
      recipients: [{ recipient_id: contributor.characterId, recipient_type: 'character' }],
      subject: thanksSubject(project.name),
      body: thanksBody({
        pilot: contributor.name,
        projectName: project.name,
        productName: context.productName,
        corporationName: context.corporationName,
        fresh: owed.before == null ? null : textLines(context.names, newSince(owed.covered, owed.before)),
        total: textLines(context.names, owed.covered),
        url: context.url,
      }),
      approvedCost: 0,
    },
    THANKS_SOURCE
  )

  if (!isFailure(outcome)) {
    await markQueued(supabase, project.id, owed, outcome.logId)
    return true
  }
  if (outcome.status === 409) {
    // The id is spent: an earlier run queued this mail. Mark the row.
    await markQueued(supabase, project.id, owed, await queuedBefore(caller, requestId))
    return false
  }
  // Not queued. A row that this run wrote goes away, so the next run tries
  // again; a row of an earlier run stays as it is, for the same reason.
  console.error(`[${TAG}] ${project.id}: mail to ${contributor.characterId} not queued: ${outcome.error}`)
  if (owed.requestId == null) {
    await supabase
      .from('industry_project_thanks')
      .delete()
      .eq('project_id', project.id)
      .eq('character_id', contributor.characterId)
      .eq('mail_number', owed.mailNumber)
      .is('queued_at', null)
  }
  return false
}

// One project: at most `budget` mails. A project page with no public origin
// (local development) sends nothing, since the mail would have a dead link.
const thankProject = async (supabase: SupabaseClient, project: ProjectRow, budget: number): Promise<ThanksSummary> => {
  const origin = siteOrigin()
  if (origin == null) return NOTHING

  const linked = await loadLinkedJobs(supabase, project.id)
  if (linked.length === 0) return NOTHING
  const participants = filter(
    (p) => p.contributed > 0,
    await loadParticipants(
      supabase,
      map((l) => l.job.jobId, linked)
    )
  )
  if (participants.length === 0) return NOTHING

  const [registrations, rows] = await Promise.all([
    loadRegistrations(supabase, project.user_id),
    loadThanks(supabase, project.id),
  ])
  const jobs = Object.fromEntries(
    map(
      (l): [string, ContributionJob] => [
        l.job.jobId,
        { typeId: l.typeId, multiplier: l.job.submissionMultiplier, reward: l.job.rewardPerContribution },
      ],
      linked
    )
  )
  const ownCharacterIds = new Set(
    chain((r: RegistrationRow) => (r.character_id == null ? [] : [Number(r.character_id)]), registrations)
  )
  const owed = owedThanks(contributorRows(participants, jobs, {}, ownCharacterIds), rows, Date.now())
  if (owed.length === 0) return NOTHING

  const corporationId = Number(project.corporation_id)
  const caller = await callerForUser(project.user_id, supabase)
  if (isFailure(caller)) throw new Error(`account read failed: ${caller.error}`)
  const sender = pickSender(await senderCandidates(caller, registrations, corporationId), corporationId)
  if (sender == null) {
    console.log(
      `[${TAG}] ${project.id}: ${owed.length} pilot(s) to thank, and no character in the corporation can send mail`
    )
    return { queued: 0, waiting: owed.length, noSender: 1 }
  }

  const now = owed.slice(0, Math.max(0, budget))
  const typeIds = uniq([Number(project.product_type_id), ...chain((o) => map((l) => l.typeId, o.covered), now)])
  const [names, corpNames] = await Promise.all([getSdeTypeNames(typeIds), corporationNames(supabase, [corporationId])])
  const context: MailContext = {
    supabase,
    caller,
    sender,
    project,
    productName: names[Number(project.product_type_id)] ?? 'group',
    corporationName: corporationLabel(corpNames, corporationId),
    names,
    url: `${origin}${projectPath(project)}`,
  }
  // One at a time, the largest contribution first.
  const queued = await reduce<Owed, Promise<number>>(
    (done, o) => done.then(async (n) => n + Number(await thankOne(context, o))),
    Promise.resolve(0),
    now
  )
  return { queued, waiting: owed.length - now.length, noSender: 0 }
}

// The mails of these projects that went to the queue in the last hour.
const queuedLastHour = async (supabase: SupabaseClient, projectIds: readonly string[]): Promise<number> => {
  if (projectIds.length === 0) return 0
  const { count, error } = await supabase
    .from('industry_project_thanks')
    .select('project_id', { count: 'exact', head: true })
    .in('project_id', [...projectIds])
    .gt('queued_at', new Date(Date.now() - THANKS_INTERVAL_MS).toISOString())
  if (error) throw new Error(`thanks count failed: ${error.message}`)
  return count ?? 0
}

// Thank the contributors of every project of a corporation: at most
// MAX_THANKS_PER_HOUR mails in an hour for the corporation. A project that
// fails does not stop the others; the next run tries it again.
export const thankContributors = async (corporationId: number): Promise<ThanksSummary> => {
  const supabase = createServiceClient()
  const projects = await loadProjects(supabase, corporationId)
  const budget = thanksBudget(
    await queuedLastHour(
      supabase,
      map((p) => p.id, projects)
    )
  )
  const summary = await reduce<ProjectRow, Promise<ThanksSummary>>(
    (done, project) =>
      done.then(async (acc) => {
        try {
          return add(acc, await thankProject(supabase, project, budget - acc.queued))
        } catch (e) {
          console.error(`[${TAG}] ${project.id} failed: ${(e as Error).message}`)
          return acc
        }
      }),
    Promise.resolve(NOTHING),
    projects
  )
  if (summary.queued > 0 || summary.waiting > 0)
    console.log(
      `[${TAG}] corp ${corporationId}: ${summary.queued} mail(s) queued, ${summary.waiting} pilot(s) wait, ` +
        `${summary.noSender} project(s) with no sender`
    )
  return summary
}
