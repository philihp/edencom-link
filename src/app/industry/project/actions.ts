'use server'

import { revalidatePath, updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { map } from 'ramda'
import { match } from 'ts-pattern'

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'

import { establishedUser } from '../../account/lib/establishedUser'
import { dispatchFreelanceJobs, dispatchSingleJob } from '../../character/dispatchRefresh'
import { ASSUMPTION, DESCRIPTION_MAX, billNeeds, parseDescription, parseMe, parseName } from './bill'
import { loadChoices } from './choices'
import { oneTypeOf } from './freelance'
import { isJobId, isProjectId, loadAltcorps, loadCorporationJob, loadOwnCharacters, loadOwnProject } from './load'
import { thankContributors } from './sendThanks'
import { slugTag } from './projectRef'
import { isSlug, parseSlug, projectPath } from './slug'
import { SLUG_SLOTS } from './slugList'
import { parseQuantity } from './stock'
import { visitorCopyTag } from './visitorCopy'

// Every write is on the cookie session; RLS pins each row to the caller, and
// the user_id filters below are belt and braces.
const requireUser = async () => {
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) redirect('/account/login')
  return { supabase, userId: user.id }
}

const LIST = '/industry/project'
const pageOf = (id: string): string => `${LIST}/${id}`
const PAGE = `${LIST}/[projectId]`

// After a write to a project: drop the stored copy that visitors get
// (visitorCopy.ts), and draw the page again. The owner's page, which comes
// next, makes the copy again from what was written.
// The page may be at the project's slug as well as its id, so every address
// of the page is drawn again.
const changed = (id: string): void => {
  updateTag(visitorCopyTag(id))
  revalidatePath(PAGE, 'page')
}

export type ActionResult = { ok?: string; error?: string }

// The table's write check refuses a row whose corporation the caller does not
// direct (Postgres 42501). On a change to a project that was saved before,
// that means the caller's character lost the Director role there since.
const RLS_REFUSED = '42501'
const writeError = (error: { code?: string; message: string }): string =>
  error.code === RLS_REFUSED
    ? 'None of your characters directs the corporation of this project now, so it cannot be changed.'
    : error.message

// Link the corporation's waiting freelance jobs to its open projects now, in
// place of a wait for the next pull: a new project, or one that is open
// again, can take the jobs that no project holds. The function is the
// service role's (industry_project_autobind); the corporation is the one of a
// project that the caller owns. Best effort: the scheduled pull runs it too.
const autobind = async (corporationId: number | null): Promise<void> => {
  if (corporationId == null) return
  const { error } = await createServiceClient().rpc('industry_project_autobind', { p_corporation_id: corporationId })
  if (error) console.error(`[industry project] autobind failed: ${error.message}`)
  await reconcileStock(corporationId)
}

// Bring the stock of the corporation's projects level with their links now
// (industry_project_stock_reconcile, design section 10 "Stock"): the units
// delivered to a job that was linked get a stack, and the ones of a job that
// was taken off are free again. The service role's function, for the
// corporation of a project that the caller owns. Best effort: each asset pull
// and each freelance pull runs it too.
const reconcileStock = async (corporationId: number | null): Promise<void> => {
  if (corporationId == null) return
  const { error } = await createServiceClient().rpc('industry_project_stock_reconcile', {
    p_corporation_id: corporationId,
  })
  if (error) console.error(`[industry project] stock reconcile failed: ${error.message}`)
}

// Queue the thank-you EVE mail for the pilots of the corporation's projects
// who have none yet (sendThanks.ts), in place of a wait for the next pull.
// The corporation is the one of a project that the caller owns. Best effort:
// each freelance pull runs it too.
const thank = async (corporationId: number | null): Promise<void> => {
  if (corporationId == null) return
  try {
    await thankContributors(corporationId)
  } catch (e) {
    console.error(`[industry project] thanks failed: ${(e as Error).message}`)
  }
}

// Which altcorp the form named. No altcorp at all is a project with no
// corporation yet; one altcorp needs no choice; with more, the form names one.
type Corporation = { ok: true; corporationId: number | null } | { ok: false }

const pickCorporation = (raw: unknown, altcorpIds: readonly number[]): Corporation => {
  const text = String(raw ?? '').trim()
  if (text === '') return { ok: true, corporationId: altcorpIds.length === 1 ? altcorpIds[0] : null }
  const id = Number(text)
  return altcorpIds.includes(id) ? { ok: true, corporationId: id } : { ok: false }
}

// Make a project and store its bill. The bill is computed here, from the SDE,
// never from what the form showed. On success the caller goes to the project.
export const makeProject = async (formData: FormData): Promise<ActionResult> => {
  const { supabase, userId } = await requireUser()
  const [choices, altcorps] = await Promise.all([loadChoices(), loadAltcorps(supabase)])

  const blueprintTypeId = Number(formData.get('blueprint'))
  const choice = choices.find((c) => c.blueprintTypeId === blueprintTypeId)
  if (!choice) return { error: 'Choose a blueprint from the list.' }

  const me = parseMe(formData.get('me'), choice.researchable)
  if (me === null) {
    return {
      error: choice.researchable
        ? 'Material efficiency must be a whole number from 0 to 10.'
        : `A ${choice.name} copy cannot be researched. Material efficiency stays 0.`,
    }
  }

  const corporation = pickCorporation(
    formData.get('corporation'),
    map((a) => a.corporationId, altcorps)
  )
  if (!corporation.ok) return { error: 'Choose one of the corporations that your characters direct.' }

  const name = parseName(formData.get('name'), choice.name)
  if (name === null) return { error: 'The name must be 80 characters or fewer.' }

  const needs = billNeeds(
    map((m) => ({ typeId: m.typeId, quantity: m.quantity, buildable: m.buildable }), choice.materials),
    me
  )
  if (needs.length === 0)
    return { error: `The ${choice.name} blueprint has no materials in our copy of the game data.` }

  const { data: project, error } = await supabase
    .from('industry_project')
    .insert({
      user_id: userId,
      corporation_id: corporation.corporationId,
      name,
      blueprint_type_id: choice.blueprintTypeId,
      product_type_id: choice.productTypeId,
      material_efficiency: me,
      role_bonus: ASSUMPTION.roleBonus,
      rig_bonus: ASSUMPTION.rigBonus,
      security_multiplier: ASSUMPTION.securityMultiplier,
    })
    .select('id')
    .single()
  if (error || !project) return { error: error?.message ?? 'The project was not saved.' }

  const { error: needsError } = await supabase.from('industry_project_need').insert(
    map(
      (n) => ({
        project_id: project.id,
        type_id: n.typeId,
        base_quantity: n.baseQuantity,
        quantity: n.quantity,
        buildable: n.buildable,
        position: n.position,
      }),
      needs
    )
  )
  if (needsError) {
    // A project with no bill is of no use: take it back, and say why.
    await supabase.from('industry_project').delete().eq('id', project.id).eq('user_id', userId)
    return { error: needsError.message }
  }

  await autobind(corporation.corporationId)
  revalidatePath(LIST)
  redirect(pageOf(project.id))
}

export const renameProject = async (id: string, formData: FormData): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const name = parseName(formData.get('name'), '')
  if (name === null) return { error: 'The name must have 1 to 80 characters.' }
  const { supabase, userId } = await requireUser()
  const { error } = await supabase
    .from('industry_project')
    .update({ name, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
  if (error) return { error: writeError(error) }
  revalidatePath(LIST)
  changed(id)
  return { ok: 'Renamed.' }
}

// Add a slug to a project, its readable address (slug.ts), and make it the
// canonical one. The old slugs keep naming the project (industry_project_slug);
// on a project with SLUG_SLOTS or more, the least recently used one is pushed
// off (industry_project_slug_add). A slug the project has already becomes
// canonical again. One slug names one project of all accounts. On success the
// owner goes to the page at its new address.
const UNIQUE_VIOLATION = '23505'
const NOT_FOUND = 'P0002'

export const setProjectSlug = async (id: string, formData: FormData): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const slug = parseSlug(formData.get('slug'))
  if (slug == null) return { error: 'A slug needs letters or digits.' }
  const { supabase } = await requireUser()
  const { data: pushed, error } = await supabase.rpc('industry_project_slug_add', {
    p_project_id: id,
    p_slug: slug,
    p_slots: SLUG_SLOTS,
  })
  if (error) {
    return {
      error: match(error.code)
        .with(UNIQUE_VIOLATION, () => 'Another project has that slug.')
        .with(NOT_FOUND, () => 'No such project.')
        .otherwise(() => writeError(error)),
    }
  }
  if (typeof pushed === 'string') updateTag(slugTag(pushed))
  updateTag(slugTag(slug))
  revalidatePath(LIST)
  changed(id)
  redirect(projectPath({ id, slug }))
}

// Take a slug off a project: the address names nothing after. When it was the
// canonical one, the project's newest other slug is canonical (a trigger), or
// the id when there is none.
export const removeProjectSlug = async (id: string, slug: string): Promise<ActionResult> => {
  if (!isProjectId(id) || !isSlug(slug)) return { error: 'No such slug.' }
  const { supabase, userId } = await requireUser()
  const { error } = await supabase.from('industry_project_slug').delete().eq('project_id', id).eq('slug', slug)
  if (error) return { error: writeError(error) }
  const { data: after } = await supabase
    .from('industry_project')
    .select('slug')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle<{ slug: string | null }>()
  updateTag(slugTag(slug))
  revalidatePath(LIST)
  changed(id)
  redirect(projectPath({ id, slug: after?.slug ?? null }))
}

// Set the owner's markdown description of a project; empty takes it off.
export const describeProject = async (id: string, formData: FormData): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const description = parseDescription(formData.get('description'))
  if (description === undefined) return { error: `The description must be ${DESCRIPTION_MAX} characters or fewer.` }
  const { supabase, userId } = await requireUser()
  const { error } = await supabase
    .from('industry_project')
    .update({ description, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
  if (error) return { error: writeError(error) }
  changed(id)
  return { ok: 'Saved.' }
}

// Close a project (done) or open it again. A closed project keeps its page;
// it stops taking new freelance jobs, and the database releases its stock
// (the trigger on industry_project): the build used the items.
export const setProjectStatus = async (id: string, status: 'open' | 'done'): Promise<ActionResult> => {
  if (!isProjectId(id) || (status !== 'open' && status !== 'done')) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const { data, error } = await supabase
    .from('industry_project')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
    .select('corporation_id')
    .maybeSingle<{ corporation_id: number | string | null }>()
  if (error) return { error: writeError(error) }
  const corporationId = data?.corporation_id == null ? null : Number(data.corporation_id)
  if (status === 'open') await autobind(corporationId)
  // A closed project gets no pull by itself, so the deliveries that no mail
  // covers yet are thanked now.
  if (status === 'done') await thank(corporationId)
  revalidatePath(LIST)
  changed(id)
  return { ok: status === 'done' ? 'Closed.' : 'Open again.' }
}

// Turn the thank-you EVE mail of a project on or off. On again: the pilots
// who delivered while it was off, and have no mail, get theirs now.
export const setThankContributors = async (id: string, on: boolean): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const { data, error } = await supabase
    .from('industry_project')
    .update({ thank_contributors: on, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
    .select('corporation_id')
    .maybeSingle<{ corporation_id: number | string | null }>()
  if (error) return { error: writeError(error) }
  if (on) await thank(data?.corporation_id == null ? null : Number(data.corporation_id))
  changed(id)
  return { ok: on ? 'Thank-you mail is on.' : 'Thank-you mail is off.' }
}

// Delete a project and its bill. On success the caller goes to the list.
export const deleteProject = async (id: string): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const { error } = await supabase.from('industry_project').delete().eq('id', id).eq('user_id', userId)
  if (error) return { error: error.message }
  updateTag(visitorCopyTag(id))
  revalidatePath(LIST)
  redirect(LIST)
}

// Read the freelance jobs of the project's corporation now: the refresh
// button of the project page. It starts the same workflow as the scheduled run,
// for this one corporation. Only the owner of an OPEN project can ask, since
// the scheduled run pulls a corporation for the same reason and no other.
export const refreshFreelanceJobs = async (id: string): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const project = await loadOwnProject(supabase, userId, id)
  if (!project) return { error: 'No such project.' }
  if (project.corporationId == null) return { error: 'This project has no corporation to read freelance jobs from.' }
  if (project.status !== 'open') return { error: 'Open the project again to read its freelance jobs.' }
  const outcome = await dispatchFreelanceJobs(userId, project.corporationId)
  changed(id)
  return match(outcome)
    .with('started', (): ActionResult => ({ ok: 'Reading the freelance jobs now. Load the page again in a minute.' }))
    .with('covered', (): ActionResult => ({ ok: 'A pull ran in the last ten minutes, or is running now.' }))
    .with('no-character', (): ActionResult => ({
      error: 'None of your characters is in the corporation of this project now.',
    }))
    .exhaustive()
}

// ── Links from a freelance job to a need ───────────────────────────────────

// The link table's write check refuses a link that is not a real one, and
// the change of a link that another account's project holds.
const linkError = (error: { code?: string; message: string }): string =>
  error.code === RLS_REFUSED
    ? 'This job cannot be linked here: the project of another account holds it, or it does not take a component of this project.'
    : error.message

// Link a freelance job to the need of this project that takes its item type:
// the owner's link by hand. A job that another project of the owner holds
// moves here, since one job counts for one project. The link by hand ends a
// hold on the job.
export const linkJob = async (projectId: string, jobId: string): Promise<ActionResult> => {
  if (!isProjectId(projectId) || !isJobId(jobId)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const project = await loadOwnProject(supabase, userId, projectId)
  if (!project) return { error: 'No such project.' }
  if (project.corporationId == null) return { error: 'This project has no corporation to take freelance jobs from.' }
  const job = await loadCorporationJob(supabase, project.corporationId, jobId)
  if (!job) return { error: 'No such freelance job in the corporation of this project.' }
  const typeId = oneTypeOf(job)
  if (typeId == null) return { error: 'Only a job that takes deliveries of one item type can be linked.' }
  if (!project.needs.some((n) => n.typeId === typeId)) return { error: 'This project has no need for the item.' }

  const { error } = await supabase.from('industry_project_binding').upsert(
    {
      job_id: jobId,
      project_id: projectId,
      type_id: typeId,
      source: 'manual',
      bound_by: userId,
      bound_at: new Date().toISOString(),
    },
    { onConflict: 'job_id' }
  )
  if (error) return { error: linkError(error) }
  const { error: holdError } = await supabase.from('industry_project_binding_hold').delete().eq('job_id', jobId)
  if (holdError) console.error(`[industry project] hold not removed: ${holdError.message}`)
  await reconcileStock(project.corporationId)
  revalidatePath(LIST)
  changed(projectId)
  return { ok: 'Linked.' }
}

// Take a freelance job off this project. The job is held first, so the next
// pull does not link it again by itself; a link by hand ends the hold.
export const unlinkJob = async (projectId: string, jobId: string): Promise<ActionResult> => {
  if (!isProjectId(projectId) || !isJobId(jobId)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const project = await loadOwnProject(supabase, userId, projectId)
  if (!project) return { error: 'No such project.' }

  const { error: holdError } = await supabase
    .from('industry_project_binding_hold')
    .upsert({ job_id: jobId, held_by: userId }, { onConflict: 'job_id', ignoreDuplicates: true })
  if (holdError) return { error: holdError.message }
  const { error } = await supabase
    .from('industry_project_binding')
    .delete()
    .eq('job_id', jobId)
    .eq('project_id', projectId)
  if (error) return { error: error.message }
  await reconcileStock(project.corporationId)
  revalidatePath(LIST)
  changed(projectId)
  return { ok: 'Taken off.' }
}

// ── Stock: the stacks a project holds ──────────────────────────────────────
// Design section 10, "Stock". One unit of stock is for one project at most,
// across the projects of every account, so the two writes that take units
// are SQL functions of the service role that count under a lock; this file
// gives them the caller's id from the cookie session, and the functions check
// that the project and the stack are that account's.

// What the stock functions refuse, as a sentence.
const stockError = (error: { code?: string; message: string }): string =>
  match(error.code)
    .with(RLS_REFUSED, () => 'This stock is not yours to allocate to this project.')
    .with('P0002', () => 'The stack is not in the assets now. Read the assets again, then try again.')
    .with('PT409', '22023', () => `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`)
    .otherwise(() => error.message)

const isStackId = (itemId: number): boolean => Number.isSafeInteger(itemId) && itemId > 0

// Allocate free units of one stack to this project: a stack of the project's
// corporation or of one of the owner's characters, of an item on the bill.
export const allocateStock = async (projectId: string, itemId: number, formData?: FormData): Promise<ActionResult> => {
  if (!isProjectId(projectId) || !isStackId(itemId)) return { error: 'No such project.' }
  const quantity = parseQuantity(formData?.get('quantity'))
  if (quantity === undefined) return { error: 'The quantity must be a whole number of 1 or more.' }
  const { userId } = await requireUser()
  const { data, error } = await createServiceClient().rpc('industry_project_stock_allocate', {
    p_user_id: userId,
    p_project_id: projectId,
    p_item_id: itemId,
    p_quantity: quantity,
  })
  if (error) return { error: stockError(error) }
  revalidatePath(LIST)
  changed(projectId)
  return Number(data) > 0 ? { ok: 'Allocated.' } : { error: 'This stack has no free unit now.' }
}

// Release stock that the owner allocated by hand: its units are free for any
// project again. A row that the database made for delivered units is not
// released here; it follows the deliveries.
export const releaseStock = async (projectId: string, stockId: string): Promise<ActionResult> => {
  if (!isProjectId(projectId) || !isProjectId(stockId)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const project = await loadOwnProject(supabase, userId, projectId)
  if (!project) return { error: 'No such project.' }
  const { error } = await supabase
    .from('industry_project_stock')
    .delete()
    .eq('id', stockId)
    .eq('project_id', projectId)
    .eq('source', 'manual')
  if (error) return { error: error.message }
  revalidatePath(LIST)
  changed(projectId)
  return { ok: 'Released.' }
}

// Move stock that the owner allocated by hand to another open project of the
// owner that has the item on its bill.
export const moveStock = async (projectId: string, stockId: string, toProjectId: string): Promise<ActionResult> => {
  if (!isProjectId(projectId) || !isProjectId(stockId) || !isProjectId(toProjectId))
    return { error: 'No such project.' }
  const { userId } = await requireUser()
  const { error } = await createServiceClient().rpc('industry_project_stock_move', {
    p_user_id: userId,
    p_stock_id: stockId,
    p_to_project_id: toProjectId,
  })
  if (error) return { error: stockError(error) }
  revalidatePath(LIST)
  changed(projectId)
  changed(toProjectId)
  return { ok: 'Moved.' }
}

// Read the assets of the project's corporation now: the refresh button of the
// stock panel. It starts the corp-assets job for the corporation, as its cell
// on /account/registrations does (coalesced: a pull in the last ten minutes,
// or one that runs now, starts nothing). The stock follows when the pull ends.
export const refreshStock = async (projectId: string): Promise<ActionResult> => {
  if (!isProjectId(projectId)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const project = await loadOwnProject(supabase, userId, projectId)
  if (!project) return { error: 'No such project.' }
  if (project.corporationId == null) return { error: 'This project has no corporation to read assets from.' }
  const characters = await loadOwnCharacters(supabase)
  const member = characters.find((c) => c.corporationId === project.corporationId)
  if (!member) return { error: 'None of your characters is in the corporation of this project now.' }
  await dispatchSingleJob(userId, 'corp-assets', { id: member.registrationId, name: member.name })
  changed(projectId)
  return {
    ok: 'Reading the assets now, unless a pull ran in the last ten minutes. Load the page again in a few minutes.',
  }
}
