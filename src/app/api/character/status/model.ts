// Pure seam of /api/character/status: the JSON answer a client (the Mission
// Control browser extension) reads in place of its own ESI calls. No I/O here;
// route.ts reads the rows and hands them in. Tested in
// test/characterStatusApi.test.ts.
import { filter, find, map, propEq, uniq } from 'ramda'

// Skills a client gets with no ?skills= — what Mission Control needs for ship
// holds (Upwell Hauler: +10% hold per level on the Torrent and Deluge), the jump
// ships and cynos, and the clone jump timer (Infomorph Synchronizing: one hour
// off the 24 h cooldown per level). Ids from the SDE, category 16.
export const DEFAULT_SKILL_IDS: readonly number[] = [
  81032, // Upwell Hauler
  33399, // Infomorph Synchronizing
  24242, // Infomorph Psychology
  33407, // Advanced Infomorph Psychology
  73910, // Elite Infomorph Psychology
  29029, // Jump Freighters
  20524, // Amarr Freighter
  20526, // Caldari Freighter
  20527, // Gallente Freighter
  20528, // Minmatar Freighter
  28656, // Black Ops
  12093, // Covert Ops
  3456, // Jump Drive Operation
  21611, // Jump Drive Calibration
  21610, // Jump Fuel Conservation
  21603, // Cynosural Field Theory
]

export const INFOMORPH_SYNCHRONIZING = 33399
const HOUR_MS = 60 * 60 * 1000
export const MAX_SKILL_IDS = 100

// ?skills=81032,33399 — a list of positive integer ids, or absent for the
// default list. Anything else is refused rather than guessed.
export const parseSkillsParam = (
  raw: string | null
): { ok: true; skillIds: number[] } | { ok: false; error: string } => {
  if (raw === null || raw.trim() === '') return { ok: true, skillIds: [...DEFAULT_SKILL_IDS] }
  const parts = raw.split(',').map((s) => s.trim())
  const valid = parts.every((s) => /^[1-9][0-9]{0,9}$/.test(s))
  if (!valid) return { ok: false, error: 'skills must be a comma-separated list of skill type ids' }
  const skillIds = uniq(map(Number, parts))
  if (skillIds.length > MAX_SKILL_IDS) return { ok: false, error: `at most ${MAX_SKILL_IDS} skills` }
  return { ok: true, skillIds }
}

// The token from `Authorization: Bearer <token>` (preferred: it keeps the
// token out of URLs and logs) or from ?token= like the CSV routes.
export const tokenOf = (authorization: string | null, queryToken: string | null): string | undefined => {
  const bearer = authorization?.match(/^Bearer\s+(\S+)\s*$/i)?.[1]
  return bearer ?? (queryToken?.trim() || undefined)
}

// Origins that may read the answer with the caller's edencom.link session
// cookie (`credentials: 'include'`). A fetch from mc2.edencom.link to
// edencom.link is same-site, so the host-only SameSite=Lax session cookie
// rides along with no change to the cookie itself; the browser only lets the
// page read the answer when it names that origin and allows credentials.
// Every other origin gets `*`, which the browser never pairs with cookies, so
// they can still read the answer only with a token.
export const CREDENTIALED_ORIGINS: readonly string[] = ['https://mc2.edencom.link']

export const corsHeaders = (origin: string | null): Record<string, string> => ({
  ...(origin !== null && CREDENTIALED_ORIGINS.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }
    : { 'Access-Control-Allow-Origin': '*' }),
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
})

// The cooldown is 24 h less one hour per level of Infomorph Synchronizing.
// With no skill row the full 24 h is the safe answer.
export const nextCloneJumpAt = (lastJump: string | null, synchronizingLevel: number | null): string | null => {
  if (!lastJump) return null
  const ms = Date.parse(lastJump)
  if (!Number.isFinite(ms)) return null
  return new Date(ms + (24 - (synchronizingLevel ?? 0)) * HOUR_MS).toISOString()
}

export type Registration = {
  id: string
  character_id: number | string
  name: string | null
  corporation_id?: number | string | null
}
export type LocationRow = {
  registration_id: string
  solar_system_id: number | string
  station_id: number | string | null
  structure_id: number | string | null
  recorded_at: string
}
export type CloneRow = {
  registration_id: string
  jump_clone_id: number | string | null
  is_home: boolean
  location_id: number | string
  location_type: string | null
  name: string | null
  implants: number[] | null
  system_id: number | string | null
}
export type CloneStateRow = {
  registration_id: string
  last_clone_jump_date: string | null
  last_station_change_date: string | null
  recorded_at: string
}
export type ShipRow = {
  registration_id: string
  ship_item_id: number | string
  ship_type_id: number | string
  ship_name: string | null
  valid_until: string
}
export type SkillRow = {
  registration_id: string
  skill_id: number | string
  active_skill_level: number
  trained_skill_level: number
}

// Name lookups the route resolves before calling in; a miss falls back to null
// so the client can still use the id.
export type Names = {
  system: (id: number) => string | null
  location: (id: number, type: string | null) => string | null
  type: (id: number) => string | null
}

export type Inputs = {
  registrations: Registration[]
  locations: LocationRow[]
  clones: CloneRow[]
  cloneStates: CloneStateRow[]
  ships: ShipRow[]
  skills: SkillRow[]
  // Last time each character's skills were pulled, by registration id.
  skillsPulledAt: Record<string, string | null>
  skillIds: number[]
  names: Names
}

const num = (v: number | string | null | undefined): number | null => (v == null ? null : Number(v))

const place = (names: Names, id: number | string, type: string | null, systemId: number | string | null) => {
  const sid = num(systemId)
  return {
    location_id: Number(id),
    location_type: type,
    location_name: names.location(Number(id), type),
    system_id: sid,
    system_name: sid == null ? null : names.system(sid),
  }
}

export const buildCharacter = (input: Inputs, reg: Registration) => {
  const { names } = input
  const mine = <T extends { registration_id: string }>(rows: T[]) =>
    filter((r: T) => r.registration_id === reg.id, rows)

  const location = find(propEq(reg.id, 'registration_id'), input.locations) as LocationRow | undefined
  const state = find(propEq(reg.id, 'registration_id'), input.cloneStates) as CloneStateRow | undefined
  const ship = find(propEq(reg.id, 'registration_id'), input.ships) as ShipRow | undefined
  const clones = mine(input.clones)
  const skillRows = mine(input.skills)
  const skillsPulledAt = input.skillsPulledAt[reg.id] ?? null

  const levelOf = (skillId: number) => find((s: SkillRow) => Number(s.skill_id) === skillId, skillRows)
  // A pulled character lacking a skill row has not trained it (level 0); one
  // never pulled has no answer (null).
  const skills = map((skillId: number) => {
    const row = levelOf(skillId)
    const level = (pick: (r: SkillRow) => number) => (row ? pick(row) : skillsPulledAt ? 0 : null)
    return {
      skill_id: skillId,
      name: names.type(skillId),
      active_level: level((r) => r.active_skill_level),
      trained_level: level((r) => r.trained_skill_level),
    }
  }, input.skillIds)

  const synchronizing = levelOf(INFOMORPH_SYNCHRONIZING)
  const home = find((c: CloneRow) => c.is_home, clones)
  const dockedId = location?.station_id ?? location?.structure_id ?? null
  const dockedType = location?.station_id != null ? 'station' : location?.structure_id != null ? 'structure' : null

  return {
    character_id: Number(reg.character_id),
    name: reg.name,
    corporation_id: num(reg.corporation_id),
    position: location
      ? {
          system_id: Number(location.solar_system_id),
          system_name: names.system(Number(location.solar_system_id)),
          docked:
            dockedId == null
              ? null
              : {
                  location_id: Number(dockedId),
                  location_type: dockedType,
                  location_name: names.location(Number(dockedId), dockedType),
                },
          pulled_at: location.recorded_at,
        }
      : null,
    ship: ship
      ? {
          item_id: Number(ship.ship_item_id),
          type_id: Number(ship.ship_type_id),
          type_name: names.type(Number(ship.ship_type_id)),
          name: ship.ship_name,
          pulled_at: ship.valid_until,
        }
      : null,
    clones: state
      ? {
          home: home ? place(names, home.location_id, home.location_type, home.system_id) : null,
          jump_clones: map(
            (c: CloneRow) => ({
              jump_clone_id: num(c.jump_clone_id),
              name: c.name,
              ...place(names, c.location_id, c.location_type, c.system_id),
              implant_type_ids: map(Number, c.implants ?? []),
            }),
            filter((c: CloneRow) => !c.is_home, clones)
          ),
          last_clone_jump_at: state.last_clone_jump_date,
          next_clone_jump_at: nextCloneJumpAt(
            state.last_clone_jump_date,
            synchronizing ? synchronizing.active_skill_level : null
          ),
          last_station_change_at: state.last_station_change_date,
          pulled_at: state.recorded_at,
        }
      : null,
    skills: { pulled_at: skillsPulledAt, list: skills },
  }
}

export const buildResponse = (input: Inputs, now: Date) => ({
  generated_at: now.toISOString(),
  characters: map((reg: Registration) => buildCharacter(input, reg), input.registrations),
})

// Every id the answer names, for the route's one batch of lookups.
export const lookupIds = (input: Pick<Inputs, 'locations' | 'clones' | 'ships' | 'skillIds'>) => ({
  systemIds: uniq([
    ...map((l: LocationRow) => Number(l.solar_system_id), input.locations),
    ...input.clones.flatMap((c) => (c.system_id != null ? [Number(c.system_id)] : [])),
  ]),
  typeIds: uniq([...input.skillIds, ...map((s: ShipRow) => Number(s.ship_type_id), input.ships)]),
  locationRefs: [
    ...input.clones.map((c) => ({ id: String(c.location_id), type: c.location_type })),
    ...input.locations.flatMap((l) => [
      ...(l.station_id != null ? [{ id: String(l.station_id), type: 'station' }] : []),
      ...(l.structure_id != null ? [{ id: String(l.structure_id), type: null }] : []),
    ]),
  ],
})
