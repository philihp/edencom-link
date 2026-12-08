// The contributor list of an industry project (docs/industry-project/
// design.md section 6): the participants of its linked freelance jobs, one
// row for each character, with the units per component and their value at
// today's Jita split. It comes from the corporation's pull, so it needs
// nothing from the contributor: a character with no account here is in it by
// name.
//
// Pure: no I/O.
import { ascend, descend, filter, groupBy, map, sortWith, sum, values } from 'ramda'

import { unitsOf } from './freelance.ts'

// The page of a pilot on EVE Who, a public directory of characters: the
// portrait of a contributor links to it (the owner's rule, 2026-12-08).
export const eveWhoHref = (characterId: number): string => `https://evewho.com/character/${characterId}`

// The corporation a pilot is in today, as the last pull read it. `name` is
// null while the name cache has not learned it.
export type PilotCorporation = { corporationId: number; name: string | null }

export const corporationText = (c: PilotCorporation): string => c.name ?? `Corporation #${c.corporationId}`

// One row of corp_freelance_job_participant: `contributed` is in the job's
// progress units. `corporation` is the pilot's own corporation (not the one
// of the job), absent or null while no pull read it.
export type Participant = {
  jobId: string
  characterId: number
  name: string
  state: string
  contributed: number
  corporation?: PilotCorporation | null
}

// A linked job: the need it fills, how much progress one unit counts, and the
// ISK that the job pays for one point of progress (absent or null: not known,
// it adds nothing).
export type ContributionJob = { typeId: number; multiplier: number | null; reward?: number | null }

// `reward` is the ISK the pilot made with these units: the reward of the
// freelance jobs they went to.
export type ContributorLine = { typeId: number; units: number; reward: number }

export type Contributor = {
  characterId: number
  name: string
  // The pilot's corporation today, or null when it is not known.
  corporation: PilotCorporation | null
  // Units delivered, over every component.
  units: number
  // Their value at Jita split. A type with no price adds nothing.
  isk: number
  // The ISK the pilot made: the rewards of the freelance jobs, over every
  // component.
  reward: number
  // The components with a delivery, the largest count first.
  lines: ContributorLine[]
  // Signed up for a job and nothing delivered yet.
  signedUpOnly: boolean
  // One of the viewer's own characters.
  yours: boolean
}

const byUnits = sortWith<ContributorLine>([descend((l) => l.units), ascend((l) => l.typeId)])

const linesOf = (rows: readonly ContributorLine[]): ContributorLine[] =>
  byUnits(
    filter(
      (l: ContributorLine) => l.units > 0,
      map(
        (group: ContributorLine[] | undefined): ContributorLine => ({
          typeId: (group ?? [])[0].typeId,
          units: sum(map((r) => r.units, group ?? [])),
          reward: sum(map((r) => r.reward, group ?? [])),
        }),
        values(groupBy((r: ContributorLine) => String(r.typeId), [...rows]))
      )
    )
  )

// The largest value first, then the most units, then the name: a pilot who
// only signed up is last.
const inOrder = sortWith<Contributor>([
  descend((c) => c.isk),
  descend((c) => c.units),
  ascend((c) => c.name.toLowerCase()),
])

// One row for each character among the participants of the linked jobs. A
// participant row of a job that the project does not hold is skipped.
export const contributorRows = (
  participants: readonly Participant[],
  jobs: Readonly<Record<string, ContributionJob>>,
  prices: Readonly<Record<number, number>>,
  ownCharacterIds: ReadonlySet<number>
): Contributor[] => {
  const held = filter((p: Participant) => jobs[p.jobId] != null, [...participants])
  return inOrder(
    map(
      (group: Participant[] | undefined): Contributor => {
        const rows = group ?? []
        const lines = linesOf(
          map(
            (p): ContributorLine => ({
              typeId: jobs[p.jobId].typeId,
              units: unitsOf(p.contributed, jobs[p.jobId].multiplier),
              reward: p.contributed * (jobs[p.jobId].reward ?? 0),
            }),
            rows
          )
        )
        const units = sum(map((l) => l.units, lines))
        return {
          characterId: rows[0].characterId,
          name: rows[0].name,
          corporation: rows[0].corporation ?? null,
          units,
          isk: sum(map((l) => l.units * (prices[l.typeId] ?? 0), lines)),
          reward: sum(map((l) => l.reward, lines)),
          lines,
          signedUpOnly: units === 0,
          yours: ownCharacterIds.has(rows[0].characterId),
        }
      },
      values(groupBy((p: Participant) => String(p.characterId), held))
    )
  )
}

export type ContributorTotals = { units: number; isk: number }

// What a set of contributors delivered together.
export const contributorTotals = (rows: readonly Contributor[]): ContributorTotals => ({
  units: sum(map((c) => c.units, rows)),
  isk: sum(map((c) => c.isk, rows)),
})

// A contributor's share of what is delivered: by value, or by units when
// nothing delivered has a price.
export const contributorShare = (c: Contributor, all: ContributorTotals): number =>
  all.isk > 0 ? c.isk / all.isk : all.units > 0 ? c.units / all.units : 0
