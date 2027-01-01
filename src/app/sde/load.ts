// The /sde explorer's reads: raw PostgREST selects on the public-read anon
// client. The table name comes from the URL, so every read first checks it
// against sde_mirror_tables().

import { sdeSupabase } from '@/utils/supabase/sde'

import { TTL_MS } from '../../sdeCache'
import { PAGE_SIZE, slugOfStem, stemOfTable } from './explorer'

export type MirrorTable = { table: string; slug: string; estimatedRows: number }

export type SdeRow = { _key: number | string; data: Record<string, unknown> }

let cached: { at: number; tables: MirrorTable[] } | null = null

// The mirror tables, cached per process like the SDE loaders. An empty or
// failed read is never cached.
export const listMirrorTables = async (): Promise<MirrorTable[]> => {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.tables
  const { data, error } = await sdeSupabase().rpc('sde_mirror_tables')
  if (error) throw new Error(`sde_mirror_tables failed: ${error.message}`)
  const tables = ((data ?? []) as Array<{ table_name: string; estimated_rows: number }>).map((row) => ({
    table: row.table_name,
    slug: slugOfStem(stemOfTable(row.table_name)),
    estimatedRows: Number(row.estimated_rows),
  }))
  if (tables.length > 0) cached = { at: Date.now(), tables }
  return tables
}

export const findMirrorTable = async (slug: string): Promise<MirrorTable | null> => {
  const tables = await listMirrorTables()
  return tables.find((t) => t.slug === slug || stemOfTable(t.table) === slug) ?? null
}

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
