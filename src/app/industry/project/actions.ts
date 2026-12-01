'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { map } from 'ramda'
import { match } from 'ts-pattern'

import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../account/lib/establishedUser'
import { dispatchFreelanceJobs } from '../../character/dispatchRefresh'
import { ASSUMPTION, billNeeds, parseMe, parseName } from './bill'
import { loadChoices } from './choices'
import { isProjectId, loadAltcorps, loadOwnProject } from './load'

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

export type ActionResult = { ok?: string; error?: string }

// The table's write check refuses a row whose corporation the caller does not
// direct (Postgres 42501). On a change to a project that was saved before,
// that means the caller's character lost the Director role there since.
const RLS_REFUSED = '42501'
const writeError = (error: { code?: string; message: string }): string =>
  error.code === RLS_REFUSED
    ? 'None of your characters directs the corporation of this project now, so it cannot be changed.'
    : error.message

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
  revalidatePath(pageOf(id))
  return { ok: 'Renamed.' }
}

// Close a project (done) or open it again. A closed project keeps its page;
// it only stops taking new freelance jobs.
export const setProjectStatus = async (id: string, status: 'open' | 'done'): Promise<ActionResult> => {
  if (!isProjectId(id) || (status !== 'open' && status !== 'done')) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const { error } = await supabase
    .from('industry_project')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
  if (error) return { error: writeError(error) }
  revalidatePath(LIST)
  revalidatePath(pageOf(id))
  return { ok: status === 'done' ? 'Closed.' : 'Open again.' }
}

// Delete a project and its bill. On success the caller goes to the list.
export const deleteProject = async (id: string): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const { error } = await supabase.from('industry_project').delete().eq('id', id).eq('user_id', userId)
  if (error) return { error: error.message }
  revalidatePath(LIST)
  redirect(LIST)
}

// Read the freelance jobs of the project's corporation now: the refresh
// button of the project page. It starts the same workflow as the hourly run,
// for this one corporation. Only the owner of an OPEN project can ask, since
// the hourly run pulls a corporation for the same reason and no other.
export const refreshFreelanceJobs = async (id: string): Promise<ActionResult> => {
  if (!isProjectId(id)) return { error: 'No such project.' }
  const { supabase, userId } = await requireUser()
  const project = await loadOwnProject(supabase, userId, id)
  if (!project) return { error: 'No such project.' }
  if (project.corporationId == null) return { error: 'This project has no corporation to read freelance jobs from.' }
  if (project.status !== 'open') return { error: 'Open the project again to read its freelance jobs.' }
  const outcome = await dispatchFreelanceJobs(userId, project.corporationId)
  revalidatePath(pageOf(id))
  return match(outcome)
    .with('started', (): ActionResult => ({ ok: 'Reading the freelance jobs now. Load the page again in a minute.' }))
    .with('covered', (): ActionResult => ({ ok: 'A pull ran in the last ten minutes, or is running now.' }))
    .with('no-character', (): ActionResult => ({
      error: 'None of your characters is in the corporation of this project now.',
    }))
    .exhaustive()
}
