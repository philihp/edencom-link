// The claimants of the pilots of a project (claimants.ts; design section 6,
// "Credit and claimants"). `character_directory` has no account id by
// design, so the fold of an account's characters under its main needs the
// service role. Nothing here returns an account id: only the main's EVE id,
// name and corporation.
import type { SupabaseClient } from '@supabase/supabase-js'
import { chain, filter, map, uniq } from 'ramda'

import { createServiceClient } from '@/utils/supabase/service'

import { claimantsFrom, mainsFrom, withClaimants, type Claimant, type RegistrationFact } from './claimants'
import type { Participant } from './contributors'
import { corporationNames, withPilotCorporations } from './load'

type Row = {
  character_id: number | string | null
  user_id: string
  name: string | null
  is_main: boolean | null
  created_at: string
  corporation_id: number | string | null
}

const IN_CHUNK = 200

const chunksOf = <T>(size: number, items: readonly T[]): T[][] =>
  items.length === 0 ? [] : [items.slice(0, size), ...chunksOf(size, items.slice(size))]

const COLUMNS = 'character_id, user_id, name, is_main, created_at, corporation_id'

const toFact = (r: Row): RegistrationFact[] =>
  r.character_id == null
    ? []
    : [
        {
          characterId: Number(r.character_id),
          userId: r.user_id,
          name: r.name ?? 'a character',
          isMain: Boolean(r.is_main),
          createdAt: r.created_at,
          corporationId: r.corporation_id == null ? null : Number(r.corporation_id),
        },
      ]

const readIn = async (column: 'character_id' | 'user_id', ids: ReadonlyArray<number | string>): Promise<Row[]> => {
  const service = createServiceClient()
  const pages = await Promise.all(
    map(
      async (chunk) =>
        (await service.from('registration').select(COLUMNS).in(column, chunk).returns<Row[]>()).data ?? [],
      chunksOf(IN_CHUNK, uniq(ids))
    )
  )
  return chain((page: Row[]) => page, pages)
}

// The claimant of each of these characters that an account here holds.
export const claimantsOf = async (characterIds: readonly number[]): Promise<Record<number, Claimant>> => {
  if (characterIds.length === 0) return {}
  const holders = await readIn('character_id', characterIds)
  if (holders.length === 0) return {}
  const accounts = await readIn(
    'user_id',
    map((r) => r.user_id, holders)
  )
  return claimantsFrom(characterIds, chain(toFact, accounts))
}

// The main character of each of these accounts, by account id. For the
// server only: the caller keeps the account ids to itself.
export const mainsOf = async (userIds: readonly string[]): Promise<Record<string, Claimant>> =>
  userIds.length === 0 ? {} : mainsFrom(chain(toFact, await readIn('user_id', userIds)))

export type Folded = {
  // The rows under their claimants, each with the claimant's corporation.
  participants: Participant[]
  claimants: Record<number, Claimant>
}

// The participants of a project as the page shows them: under their
// claimants, with the corporation each claimant is in. A main that never
// delivered has no affiliation row from the freelance pull, so its
// corporation comes from its registration.
export const foldParticipants = async (supabase: SupabaseClient, raw: readonly Participant[]): Promise<Folded> => {
  const claimants = await claimantsOf(map((p) => p.characterId, raw))
  const folded = await withPilotCorporations(supabase, withClaimants(raw, claimants))
  const byClaimant = new Map(map((c): [number, Claimant] => [c.characterId, c], Object.values(claimants)))
  const fallbackId = (p: Participant): number | null =>
    p.corporation == null ? (byClaimant.get(p.characterId)?.corporationId ?? null) : null
  const missing = uniq(filter((id): id is number => id != null, map(fallbackId, folded)))
  const names = missing.length === 0 ? {} : await corporationNames(supabase, missing)
  return {
    claimants,
    participants: map((p): Participant => {
      const id = fallbackId(p)
      return id == null ? p : { ...p, corporation: { corporationId: id, name: names[id] ?? null } }
    }, folded),
  }
}

type ParticipantRow = {
  job_id: string
  character_id: number | string
  name: string
  state: string
  contributed: number | string
}

// The rows of the viewer's own characters in these jobs, by their own names,
// for a viewer who is not the owner: the account sees its own characters
// below its row. On the service role (a visitor cannot read the participant
// table), so it names the jobs of the one project and the caller's own
// characters.
export const loadOwnParticipants = async (
  jobIds: readonly string[],
  ownCharacterIds: readonly number[]
): Promise<Participant[]> => {
  if (jobIds.length === 0 || ownCharacterIds.length === 0) return []
  const service = createServiceClient()
  const pages = await Promise.all(
    map(
      async (chunk) =>
        (
          await service
            .from('corp_freelance_job_participant')
            .select('job_id, character_id, name, state, contributed')
            .in('job_id', chunk)
            .in('character_id', [...ownCharacterIds])
            .returns<ParticipantRow[]>()
        ).data ?? [],
      chunksOf(IN_CHUNK, uniq(jobIds))
    )
  )
  return map(
    (r: ParticipantRow): Participant => ({
      jobId: r.job_id,
      characterId: Number(r.character_id),
      name: r.name,
      state: r.state,
      contributed: Number(r.contributed),
    }),
    chain((page: ParticipantRow[]) => page, pages)
  )
}
