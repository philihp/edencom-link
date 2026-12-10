// Claimants of an industry project (docs/industry-project/design.md section
// 6, "Credit and claimants"). The credit on the board is the delivery, and a
// delivery is shown under its claimant: the main character of the account
// that holds the delivering character, or the character itself when no
// account here holds it (the owner's rule, 2026-12-09). So the deliveries of
// an account's alts are one row and one slice of the bar, under the main.
//
// Pure: no I/O. loadClaimants.ts reads the registrations.
import { ascend, descend, filter, groupBy, head, map, reduce, sortWith, uniq } from 'ramda'

import type { Participant } from './contributors.ts'

// One registration, as the fold needs it. `userId` never leaves the server.
export type RegistrationFact = {
  characterId: number
  userId: string
  name: string
  isMain: boolean
  createdAt: string
  corporationId: number | null
}

export type Claimant = { characterId: number; name: string; corporationId: number | null }

// A character that two accounts hold: the newest registration decides.
const newestFirst = sortWith<RegistrationFact>([descend((r) => r.createdAt)])

// The main of an account: the character flagged main, else the oldest
// registration (pickMain of src/app/bpos/slug.ts, the same rule).
const mainFirst = sortWith<RegistrationFact>([descend((r) => Number(r.isMain)), ascend((r) => r.createdAt)])

// The claimant of each of these characters that an account holds. A
// character that no account holds is absent: it is its own claimant.
export const claimantsFrom = (
  characterIds: readonly number[],
  registrations: readonly RegistrationFact[]
): Record<number, Claimant> => {
  const byCharacter = groupBy((r: RegistrationFact) => String(r.characterId), [...registrations])
  const byUser = groupBy((r: RegistrationFact) => r.userId, [...registrations])
  return reduce(
    (acc: Record<number, Claimant>, characterId: number) => {
      const holder = head(newestFirst(byCharacter[String(characterId)] ?? []))
      const main = holder ? head(mainFirst(byUser[holder.userId] ?? [])) : undefined
      return main
        ? {
            ...acc,
            [characterId]: { characterId: main.characterId, name: main.name, corporationId: main.corporationId },
          }
        : acc
    },
    {},
    uniq(characterIds)
  )
}

// The main of each account, by account id.
export const mainsFrom = (registrations: readonly RegistrationFact[]): Record<string, Claimant> =>
  Object.fromEntries(
    Object.entries(groupBy((r: RegistrationFact) => r.userId, [...registrations])).flatMap(([userId, group]) => {
      const main = head(mainFirst(group ?? []))
      return main
        ? [[userId, { characterId: main.characterId, name: main.name, corporationId: main.corporationId }] as const]
        : []
    })
  )

// The same rows under their claimants: the id and the name of the main in
// place of the alt's. The corporation is the claimant's too, so the one that
// was read for the alt is dropped.
export const withClaimants = (
  participants: readonly Participant[],
  claimants: Readonly<Record<number, Claimant>>
): Participant[] =>
  map((p): Participant => {
    const claimant = claimants[p.characterId]
    return claimant && claimant.characterId !== p.characterId
      ? {
          jobId: p.jobId,
          characterId: claimant.characterId,
          name: claimant.name,
          state: p.state,
          contributed: p.contributed,
        }
      : p
  }, participants)

// The rows of the viewer's own characters, by their own names: what the
// account sees below its own row.
export const ownRows = (participants: readonly Participant[], ownCharacterIds: ReadonlySet<number>): Participant[] =>
  filter((p: Participant) => ownCharacterIds.has(p.characterId), [...participants])

// The worst state first: a row shows "failed" when one of its mails failed.
const MARK_ORDER = ['failed', 'waiting', 'sent'] as const
type Mark = (typeof MARK_ORDER)[number]

const worse = (a: Mark | undefined, b: Mark): Mark =>
  a == null || MARK_ORDER.indexOf(b) < MARK_ORDER.indexOf(a) ? b : a

// The thank-you mail marks, which are by delivering character, under the
// claimants of those characters.
export const claimantMarks = (
  marks: Readonly<Record<number, Mark>>,
  claimants: Readonly<Record<number, Claimant>>
): Record<number, Mark> =>
  reduce(
    (acc: Record<number, Mark>, [id, mark]: [string, Mark]) => {
      const key = claimants[Number(id)]?.characterId ?? Number(id)
      return { ...acc, [key]: worse(acc[key], mark) }
    },
    {},
    Object.entries(marks) as Array<[string, Mark]>
  )
