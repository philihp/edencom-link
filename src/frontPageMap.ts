// `pnpm run front-page-map` — lay out the front page map once and store it in
// src/app/home/regionMap.json (the owner's rule, 2026-12-12: the map is
// "statically arranged", made by a script, not laid out on each request).
//
// The map holds every system of the home regions (Insmother, Wicked Creek,
// Scalding Pass) as a dot, linked by its stargates. A system is FEATURED —
// drawn as a bubble with its index bars — when somebody watches its indexes
// (watched_system, every account) or an industry job of ours has run in it.
//
//   pnpm run front-page-map                       # featured set from the database (service role)
//   pnpm run front-page-map -- --systems 30000541,30000772
//
// The SDE reads are public (anon key). The featured set needs the service
// role, since watched_system is per account; --systems gives it by hand.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { createClient } from '@supabase/supabase-js'
import { chain, map, uniq } from 'ramda'

import { HIDDEN_SYSTEM_IDS, layoutRegionMap, pickMapSystems, type MapInput } from './app/home/regionLayout.ts'

// Insmother, home of C-J6MT: drawn whole. The other two regions only near a
// featured system.
const HOME_REGION_ID = 10000009
const NEAR_JUMPS = 2
const REGIONS = ['Insmother', 'Wicked Creek', 'Scalding Pass']
const OUT = resolve(import.meta.dirname, 'app/home/regionMap.json')
const PAGE = 1000

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_KEY
if (!url || !anonKey) throw new Error('front-page-map: missing SUPABASE_URL / anon key')
const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })

type SystemRow = {
  system_id: number
  name: string
  region_id: number
  position_x: number
  position_z: number
}

const readSystems = async (): Promise<SystemRow[]> => {
  const { data, error } = await anon
    .from('sde_kspace_system')
    .select('system_id, name, region_id, position_x, position_z')
    .in('region_name', REGIONS)
    .order('system_id')
    .range(0, PAGE - 1)
  if (error) throw new Error(`reading sde_kspace_system failed: ${error.message}`)
  return (data ?? []) as SystemRow[]
}

const readGates = async (ids: number[]): Promise<[number, number][]> => {
  const { data, error } = await anon
    .from('sde_system_jump')
    .select('from_system_id, to_system_id')
    .in('from_system_id', ids)
    .range(0, PAGE * 5 - 1)
  if (error) throw new Error(`reading sde_system_jump failed: ${error.message}`)
  return map(
    (r: { from_system_id: number; to_system_id: number }): [number, number] => [
      Number(r.from_system_id),
      Number(r.to_system_id),
    ],
    data ?? []
  )
}

// Watched by anyone, or an industry job of ours ran there (the structures the
// industry-systems job resolves). Service role only.
const readFeatured = async (): Promise<number[]> => {
  const { sudoSupabase } = await import('./supabase.js')
  const [watched, jobs] = await Promise.all([
    sudoSupabase
      .from('watched_system')
      .select('system_id')
      .range(0, PAGE * 10 - 1),
    sudoSupabase.rpc('industry_job_structure_system_ids', { p_floor: 0 }),
  ])
  if (watched.error) throw new Error(`reading watched_system failed: ${watched.error.message}`)
  if (jobs.error) throw new Error(`reading job systems failed: ${jobs.error.message}`)
  return uniq([
    ...map((r: { system_id: number }) => Number(r.system_id), watched.data ?? []),
    ...((jobs.data ?? []) as number[]).map(Number),
  ])
}

const main = async () => {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { systems: { type: 'string' } },
  })
  const featured = new Set(
    values.systems
      ? chain((s: string) => (s.trim() ? [Number(s)] : []), values.systems.split(','))
      : await readFeatured()
  )
  const candidates = (await readSystems()).filter((s) => !HIDDEN_SYSTEM_IDS.has(s.system_id))
  const gates = await readGates(map((s) => s.system_id, candidates))
  const kept = pickMapSystems(
    map((s) => ({ systemID: s.system_id, regionID: s.region_id }), candidates),
    gates,
    featured,
    HOME_REGION_ID,
    NEAR_JUMPS
  )
  const systems = candidates.filter((s) => kept.has(s.system_id))
  const inputs: MapInput[] = map(
    (s: SystemRow) => ({
      systemID: s.system_id,
      name: s.name,
      regionID: s.region_id,
      x: s.position_x,
      z: s.position_z,
      featured: featured.has(s.system_id),
    }),
    systems
  )
  const result = layoutRegionMap(inputs, gates)
  writeFileSync(OUT, `${JSON.stringify(result)}\n`)
  console.log(
    `[front-page-map] ${result.nodes.length} systems, ${result.nodes.filter((n) => n.featured).length} featured, ` +
      `${result.edges.length} gates, ${result.width}×${result.height} → ${OUT}`
  )
}

await main()
