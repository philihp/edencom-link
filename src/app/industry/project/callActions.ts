'use server'
// The writes of a call (docs/industry-project/design.md section 7): a
// signed-in pilot says how many units of a component they will deliver, or
// takes that back. A call is stored by the service role only, after these
// checks: the caller can open the project, the project is open, a character
// of the account signed up in game for an active freelance job of the need,
// and the quantity is not more than what is open to the caller. A call
// reserves nothing; the check keeps a call from showing more than the need.
import { revalidatePath, updateTag } from 'next/cache'
import { filter, map } from 'ramda'

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'

import { establishedUser } from '../../account/lib/establishedUser'
import { dispatchJobForCharacters, dispatchSingleJob } from '../../character/dispatchRefresh'
import { openProject } from './access'
import { maxCall, needCallState, needCallsOf, parseCallQuantity } from './calls'
import { contributorRows } from './contributors'
import { deliveredByType, isActive, type LinkedJob } from './freelance'
import { isProjectId, loadAltcorps, loadLinkedJobs, loadOwnCharacters, loadParticipants } from './load'
import { loadProjectCalls } from './loadCalls'
import { foldParticipants, loadOwnParticipants, mainsOf } from './loadClaimants'
import { loadAllocated } from './loadShared'
import { inHand } from './stock'
import { visitorCopyTag } from './visitorCopy'

export type CallResult = { ok?: string; error?: string }

const PAGE = '/industry/project/[projectId]'

// Drop the stored copy that visitors get, and draw the page again.
const changed = (projectId: string): void => {
  updateTag(visitorCopyTag(projectId))
  revalidatePath(PAGE, 'page')
}

// Read the industry jobs of the caller's characters and altcorps now, so that
// a build shows behind the call in about a minute. Best-effort: the call is
// stored whether this works or not.
const readBuilds = async (
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  characters: Awaited<ReturnType<typeof loadOwnCharacters>>
): Promise<void> => {
  try {
    const altcorps = await loadAltcorps(supabase)
    await Promise.all([
      dispatchJobForCharacters(
        userId,
        'character-industry-jobs',
        map((c) => ({ id: c.registrationId, name: c.name }), characters)
      ),
      ...map(
        (a) => dispatchSingleJob(userId, 'corp-industry-jobs', { id: a.directorRegistrationId, name: null }),
        altcorps
      ),
    ])
  } catch (error) {
    console.error(`[industry project] the build check was not started: ${(error as Error).message}`)
  }
}

export const saveCall = async (projectId: string, typeId: number, rawQuantity: string): Promise<CallResult> => {
  const quantity = parseCallQuantity(rawQuantity)
  if (!isProjectId(projectId) || !Number.isSafeInteger(typeId)) return { error: 'No such project.' }
  if (quantity == null) return { error: 'Give a whole number of units, 1 or more.' }

  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) return { error: 'Sign in to call.' }
  const opened = await openProject(projectId, user, supabase, undefined)
  if (!opened) return { error: 'No such project.' }
  const { project } = opened
  if (project.status !== 'open') return { error: 'This project is done.' }
  const need = project.needs.find((n) => n.typeId === typeId)
  if (!need) return { error: 'This project does not need that item.' }

  const service = createServiceClient()
  const [linked, allocated, characters, calls, mains] = await Promise.all([
    loadLinkedJobs(service, projectId),
    loadAllocated(service, projectId),
    loadOwnCharacters(supabase),
    loadProjectCalls(projectId),
    mainsOf([user.id]),
  ])
  const main = mains[user.id]
  if (!main) return { error: 'Add a character to your account first.' }
  const jobs = filter((l: LinkedJob) => l.typeId === typeId && isActive(l.job), linked)
  if (jobs.length === 0) return { error: 'No active freelance job takes this item now.' }

  const ownIds = map((c) => c.characterId, characters)
  const signedUp = await loadOwnParticipants(
    map((l) => l.job.jobId, jobs),
    ownIds
  )
  if (signedUp.length === 0) {
    return {
      error: `Sign up in game first for the freelance job "${jobs[0].job.name}". The sign-up shows here in about 5 minutes.`,
    }
  }

  // The same state as the page shows: every delivery under its claimant.
  const { participants } = await foldParticipants(
    service,
    await loadParticipants(
      service,
      map((l) => l.job.jobId, linked)
    )
  )
  const jobsById = Object.fromEntries(
    map(
      (l): [string, { typeId: number; multiplier: number | null }] => [
        l.job.jobId,
        { typeId: l.typeId, multiplier: l.job.submissionMultiplier },
      ],
      linked
    )
  )
  const contributors = contributorRows(participants, jobsById, {}, new Set())
  const deliveredOf = (claimantId: number): number =>
    contributors.find((c) => c.characterId === claimantId)?.lines.find((l) => l.typeId === typeId)?.units ?? 0
  const state = needCallState(
    need.quantity,
    inHand(deliveredByType(linked)[typeId] ?? 0, allocated[typeId] ?? 0),
    needCallsOf(calls, typeId, deliveredOf)
  )
  const most = maxCall(state, main.characterId, deliveredOf(main.characterId))
  if (most <= 0) return { error: 'Nothing of this component is open now.' }
  if (quantity > most) return { error: `You can call ${most} at most now.` }

  const { error } = await service
    .from('industry_project_call')
    .upsert(
      { project_id: projectId, type_id: typeId, user_id: user.id, quantity, updated_at: new Date().toISOString() },
      { onConflict: 'project_id,type_id,user_id' }
    )
  if (error) {
    console.error(`[industry project] call failed: ${error.message}`)
    return { error: 'The call was not saved. Try again.' }
  }
  changed(projectId)
  await readBuilds(supabase, user.id, characters)
  return { ok: 'Called.' }
}

// Take a call back. Under the caller's own rights: RLS lets an account delete
// its own calls only.
export const withdrawCall = async (projectId: string, typeId: number): Promise<CallResult> => {
  if (!isProjectId(projectId) || !Number.isSafeInteger(typeId)) return { error: 'No such project.' }
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) return { error: 'Sign in first.' }
  const { error } = await supabase
    .from('industry_project_call')
    .delete()
    .eq('project_id', projectId)
    .eq('type_id', typeId)
    .eq('user_id', user.id)
  if (error) {
    console.error(`[industry project] withdraw failed: ${error.message}`)
    return { error: 'The call was not taken back. Try again.' }
  }
  changed(projectId)
  return { ok: 'Taken back.' }
}
