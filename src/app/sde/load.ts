// The /sde explorer's reads: raw PostgREST selects on the public-read anon
// client. The table name comes from the URL, so it must be one of SDE_TABLES.

import { sdeSupabase } from '@/utils/supabase/sde'

import { PAGE_SIZE, slugOfStem, stemOfTable } from './explorer'

export type MirrorTable = { table: string; slug: string }

export type SdeRow = { _key: number | string; data: Record<string, unknown> }

// The mirror tables, one per JSONL file of CCP's SDE (the stems
// src/jobs/sdeMirror.js makes). Add a line when CCP adds a file.
const SDE_STEMS = [
  'agent_types',
  'agents_in_space',
  'ancestries',
  'bloodlines',
  'blueprints',
  'categories',
  'certificates',
  'character_attributes',
  'character_titles',
  'clone_grades',
  'compressible_types',
  'contraband_types',
  'control_tower_resources',
  'corporation_activities',
  'dbuff_collections',
  'dogma_attribute_categories',
  'dogma_attributes',
  'dogma_effects',
  'dogma_units',
  'dynamic_item_attributes',
  'factions',
  'freelance_job_schemas',
  'graphics',
  'groups',
  'icons',
  'landmarks',
  'map_asteroid_belts',
  'map_constellations',
  'map_moons',
  'map_planets',
  'map_regions',
  'map_secondary_suns',
  'map_solar_systems',
  'map_stargates',
  'map_stars',
  'market_groups',
  'masteries',
  'mercenary_tactical_operations',
  'meta_groups',
  'npc_characters',
  'npc_corporation_divisions',
  'npc_corporations',
  'npc_stations',
  'planet_resources',
  'planet_schematics',
  'races',
  'skin_licenses',
  'skin_materials',
  'skins',
  'sovereignty_upgrades',
  'station_operations',
  'station_services',
  'translation_languages',
  'type_bonus',
  'type_dogma',
  'type_materials',
  'types',
]

export const SDE_TABLES: MirrorTable[] = SDE_STEMS.map((stem) => ({ table: `sde_${stem}`, slug: slugOfStem(stem) }))

export const findMirrorTable = (slug: string): MirrorTable | null =>
  SDE_TABLES.find((t) => t.slug === slug || stemOfTable(t.table) === slug) ?? null

// One page, 1-based, in _key order, with the planner's count (exact for a
// small table).
export const readPage = async (table: string, page: number): Promise<{ rows: SdeRow[]; count: number }> => {
  const from = (page - 1) * PAGE_SIZE
  const { data, error, count } = await sdeSupabase()
    .from(table)
    .select('_key, data', { count: 'estimated' })
    .order('_key')
    .range(from, from + PAGE_SIZE - 1)
  if (error) throw new Error(`${table} failed: ${error.message}`)
  return { rows: (data ?? []) as SdeRow[], count: count ?? 0 }
}

// Is the table keyed by a number? Read from its first row.
export const hasNumericKey = async (table: string): Promise<boolean> => {
  const { data } = await sdeSupabase().from(table).select('_key').order('_key').limit(1)
  return typeof data?.[0]?._key === 'number'
}

// How many rows come before `key`, and whether `key` exists: one count over
// the primary key index, then one probe.
export const rowsBefore = async (table: string, key: number | string): Promise<number | null> => {
  const [found, before] = await Promise.all([
    sdeSupabase().from(table).select('_key').eq('_key', key).limit(1),
    sdeSupabase().from(table).select('_key', { count: 'exact', head: true }).lt('_key', key),
  ])
  if (found.error || before.error || !found.data?.length) return null
  return before.count ?? null
}
