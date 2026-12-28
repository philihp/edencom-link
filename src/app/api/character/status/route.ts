import { NextRequest, NextResponse } from 'next/server'
import { fromPairs, map } from 'ramda'

import { RequestTiming, withRequestTiming } from '@/app/api/requestTiming'
import { fetchStationNames } from '@/app/stationNames'
import { fetchSystemNames } from '@/app/systemNames'
import { getSdeTypeNames } from '@/sdeTypes'
import { establishedUser } from '@/app/account/lib/establishedUser'
import { resolvePlayer, resolvePlayerByUserId } from '@/utils/apiToken'

import {
  buildResponse,
  corsHeaders,
  lookupIds,
  parseSkillsParam,
  tokenOf,
  type CloneRow,
  type CloneStateRow,
  type LocationRow,
  type Registration,
  type ShipRow,
  type SkillRow,
} from './model'

// JSON for clients that plan with the player's characters (the Mission Control
// browser extension): each character's position, ship, home and jump clones,
// clone jump timer and selected skills, every part with the time of its last
// pull from ESI (character-status, every 6 h). Read only, from the stored copy;
// it never calls ESI. Authenticated by the account's api_token, sent as
// `Authorization: Bearer <token>` or ?token=; with no token, by the caller's
// edencom.link session cookie.
//
// CORS: any origin may read the answer with a token (`*`), since then it
// depends on the token alone. The origins in CREDENTIALED_ORIGINS (the Mission
// Control site) may also read it with the session cookie; see corsHeaders.
export const dynamic = 'force-dynamic'

const json = (request: NextRequest, body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { ...corsHeaders(request.headers.get('origin')), 'Cache-Control': 'no-store' },
  })

// A token, when sent, decides alone: a wrong token is a 401 even for a caller
// who is signed in. With no token, the session cookie of a signed-in member.
const playerFor = async (token: string | undefined) => {
  if (token) return resolvePlayer(token)
  const user = await establishedUser()
  return user
    ? resolvePlayerByUserId(user.id)
    : ({ ok: false, status: 401, error: 'Not signed in and no api token' } as const)
}

const handler = async (request: NextRequest, _context: unknown, timing: RequestTiming): Promise<NextResponse> => {
  const { searchParams } = new URL(request.url)

  const skills = parseSkillsParam(searchParams.get('skills'))
  if (!skills.ok) return json(request, { error: skills.error }, 400)

  const player = await playerFor(tokenOf(request.headers.get('authorization'), searchParams.get('token')))
  if (!player.ok) return json(request, { error: player.error }, player.status)

  const { supabase, userId, registrationIds: ids } = player
  // Service role: every read is scoped to the token owner's registrations.
  const [registrations, locations, clones, cloneStates, ships, skillRows, skillsPulled] = await Promise.all([
    supabase.from('registration').select('id, character_id, name, corporation_id').eq('user_id', userId).order('name'),
    supabase
      .from('character_location')
      .select('registration_id, solar_system_id, station_id, structure_id, recorded_at')
      .in('registration_id', ids),
    supabase
      .from('character_clone')
      .select('registration_id, jump_clone_id, is_home, location_id, location_type, name, implants, system_id')
      .in('registration_id', ids),
    supabase
      .from('character_clone_state')
      .select('registration_id, last_clone_jump_date, last_station_change_date, recorded_at')
      .in('registration_id', ids),
    supabase
      .from('character_ship')
      .select('registration_id, ship_item_id, ship_type_id, ship_name, valid_until')
      .in('registration_id', ids),
    supabase
      .from('character_skill')
      .select('registration_id, skill_id, active_skill_level, trained_skill_level')
      .in('registration_id', ids)
      .in('skill_id', skills.skillIds),
    // Each pull extends valid_until of every current skill row, so the newest
    // one is the character's last skill pull (index on registration_id).
    Promise.all(
      map(
        (id: string) =>
          supabase
            .from('character_skill')
            .select('valid_until')
            .eq('registration_id', id)
            .order('valid_until', { ascending: false })
            .limit(1)
            .maybeSingle()
            .then(({ data, error }) => ({ id, at: (data?.valid_until as string | undefined) ?? null, error })),
        ids
      )
    ),
  ])

  const failed = [registrations, locations, clones, cloneStates, ships, skillRows].some((r) => r.error)
  if (failed || skillsPulled.some((s) => s.error)) return json(request, { error: 'Query failed' }, 500)

  const rows = {
    locations: (locations.data ?? []) as LocationRow[],
    clones: (clones.data ?? []) as CloneRow[],
    ships: (ships.data ?? []) as ShipRow[],
    skillIds: skills.skillIds,
  }
  const { systemIds, typeIds, locationRefs } = lookupIds(rows)
  const stationIds = locationRefs.filter((l) => l.type === 'station').map((l) => Number(l.id))
  const structureIds = locationRefs.filter((l) => l.type !== 'station').map((l) => Number(l.id))

  const [systemNames, typeNames, stationNames, structures] = await Promise.all([
    fetchSystemNames(systemIds, supabase),
    getSdeTypeNames(typeIds),
    fetchStationNames(stationIds, supabase),
    structureIds.length
      ? supabase.from('universe_structure').select('structure_id, name').in('structure_id', structureIds)
      : Promise.resolve({ data: [] }),
  ])
  const structureNames = fromPairs(
    ((structures.data ?? []) as Array<{ structure_id: number | string; name: string | null }>).map((s) => [
      String(s.structure_id),
      s.name,
    ])
  ) as Record<string, string | null>

  const body = buildResponse(
    {
      ...rows,
      registrations: (registrations.data ?? []) as Registration[],
      cloneStates: (cloneStates.data ?? []) as CloneStateRow[],
      skills: (skillRows.data ?? []) as SkillRow[],
      skillsPulledAt: fromPairs(skillsPulled.map((s) => [s.id, s.at])),
      names: {
        system: (id) => systemNames[id] ?? null,
        type: (id) => typeNames[id] ?? null,
        location: (id, type) =>
          type === 'station' ? (stationNames[id] ?? null) : (structureNames[String(id)] ?? null),
      },
    },
    new Date()
  )
  timing.rows = body.characters.length
  return json(request, body)
}

export const GET = withRequestTiming({ route: '/api/character/status', surface: 'api_json', field: null }, handler)

export const OPTIONS = (request: NextRequest) =>
  new NextResponse(null, { status: 204, headers: corsHeaders(request.headers.get('origin')) })
