// The stored copy of a public project: all that the page of a visitor and the
// link preview show (docs/industry-project/design.md section 10, "Load
// time"). A page that people open from a link must show in under 500 ms (the
// owner's rule, 2026-12-08), and a visitor's page made from the database
// took 0.65 to 0.85 s: about 12 reads, some of them one after the other. So
// the result of those reads is kept in Next's data cache, and a visit reads
// the copy and not the database.
//
// Only a project that everybody can open has a copy (its share row names no
// one). A project shared with a corporation, an alliance or a signed link,
// or with nobody, is stored as "not open", and its page is made from the
// database as before, with the full access check (access.ts). The copy holds
// no secret. It does hold the owner's account id, which tells the page that
// the viewer is the owner; that id is never sent to a page.
//
// How the copy stays fresh:
//   - A visit to a copy that is more than STALE_SECONDS old gets that copy at
//     once, and the copy is made again after the answer is sent.
//   - Each change by the owner (actions.ts, shareActions.ts) drops the copy
//     with dropVisitorCopy; the owner's page, which comes next, makes it
//     again.
//   - After each freelance pull, the workflow opens the page of each open
//     project of the corporation (warmCopies.ts), so the copy is made again
//     with what the pull brought.
//
// A read that fails is never stored: the builder throws, and the copy that
// was there stays. So the page of a public project still shows while the
// database does not answer.
import { unstable_cache } from 'next/cache'
import { cache } from 'react'

import { withReadCheck } from '@/utils/supabase/readCheck'

import { namesNoOne } from '../../shareLadder'
import { fetchProject, fetchShareRow } from './access'
import type { Participant } from './contributors'
import type { LinkedJob } from './freelance'
import { isProjectId, type Project } from './load'
import { loadPricesAndNames } from './loadPrices'
import type { ProjectCall } from './loadCalls'
import { fetchSharedProject } from './loadShared'
import type { Recipe } from './materials'
import type { ProgressPoint } from './timeline'

export type VisitorCopy = {
  project: Project
  // The account that owns the project. Never sent to a page.
  userId: string
  linked: LinkedJob[]
  participants: Participant[]
  history: ProgressPoint[]
  allocated: Record<number, number>
  corporationName: string | null
  // The calls, each under its claimant: no account id.
  calls: ProjectCall[]
  prices: Record<number, number>
  recipes: Record<number, Recipe>
  names: Record<number, string>
}

type Stored = { open: true; copy: VisitorCopy } | { open: false }

const NOT_OPEN: Stored = { open: false }

// A copy older than this is made again after the visit that read it.
const STALE_SECONDS = 60

// The data cache outlives a deployment. Add 1 when the shape of VisitorCopy
// changes, so that new code never reads a copy with the old shape.
const SHAPE = 'v4'

export const visitorCopyTag = (projectId: string): string => `industry-project:${projectId}`

const readAll = async (projectId: string): Promise<Stored> => {
  const [found, share] = await Promise.all([fetchProject(projectId), fetchShareRow(projectId)])
  if (!found || !share || !namesNoOne(share)) return NOT_OPEN
  const { project, userId } = found
  const [shared, { priced, names }] = await Promise.all([fetchSharedProject(project), loadPricesAndNames(project)])
  return {
    open: true,
    copy: {
      project,
      userId,
      linked: shared.linked,
      participants: shared.participants,
      history: shared.history,
      allocated: shared.allocated,
      corporationName: shared.corporationName,
      calls: shared.calls,
      prices: priced.prices,
      recipes: priced.recipes,
      names,
    },
  }
}

// What is stored. It throws when a read got no good answer, so that "the
// database did not answer" is never stored as "no such project" or as a
// project with no jobs.
const build = async (projectId: string): Promise<Stored> => {
  const { value, failed } = await withReadCheck(() => readAll(projectId))
  if (failed) throw new Error(`[industry project] the copy of ${projectId} was not made: a read failed`)
  return value
}

// Next makes the key of a stored result from the text of the function, the
// key parts and the arguments. The text of a function is not the same in
// each bundle (the page, the card route) and can change with each build, and
// then each of them would keep a copy of its own and a deployment would lose
// every copy. So the function gets a fixed text, and the key is the same
// everywhere: the key parts below are all that tells one copy from another.
export const withFixedText = <T>(read: () => Promise<T>): (() => Promise<T>) =>
  Object.assign(read, { toString: () => 'industry-project-visitor-copy' })

const stored = (projectId: string): Promise<Stored> =>
  unstable_cache(
    withFixedText(() => build(projectId)),
    ['industry-project-visitor-copy', SHAPE, projectId],
    { tags: [visitorCopyTag(projectId)], revalidate: STALE_SECONDS }
  )()

// The copy of a project that everybody can open, or null: not a project, not
// open to everybody, or no copy and the database did not answer. With null,
// the page reads the database. Once for a request: the link preview and the
// page both ask.
export const readVisitorCopy = cache(async (projectId: string): Promise<VisitorCopy | null> => {
  if (!isProjectId(projectId)) return null
  try {
    const found = await stored(projectId)
    return found.open ? found.copy : null
  } catch (error) {
    console.error((error as Error).message)
    return null
  }
})
