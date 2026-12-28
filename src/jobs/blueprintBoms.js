// Precomputes the raw-material BOMs of every Tech II ship blueprint for every
// rig and ME choice (the pure fold is src/blueprintBom.ts) and upserts one
// JSON blob per blueprint into `blueprint_bom`. Run as the last tail step of
// the sde-mirror workflow (src/workflows/sdeMirror.ts, the encodeBoms step),
// after every file has landed.
//
// Reads the raw sde_blueprints table rather than the sde_blueprint_product
// view, because the workflow refreshes that view in its finalize step, after
// this one. Reads with the service-role key like the other tail encoders: the
// anon role's 3 s statement timeout is too short for paging the mirror.
//
// CLI-runnable: `pnpm run blueprint-boms` encodes against the current mirror
// and stamps the rows with the latest completed sde_build.
import { chain, splitEvery } from 'ramda'

import { bomBlob, recipesByProduct, techTwoShipRecipes } from '../blueprintBom.ts'
import { sudoSupabase } from '../supabase.js'
import { cli, forEachSequential, writeWithSchemaRetry } from './lib.js'

const PAGE_SIZE = 1000
const ID_CHUNK = 500
// Each blob is tens of KB, so write a few at a time.
const WRITE_CHUNK = 10

const ACTIVITIES = ['manufacturing', 'reaction']

const readBlueprints = async (from = 0, acc = []) => {
  const { data, error } = await sudoSupabase
    .from('sde_blueprints')
    .select('_key, manufacturing:data->activities->manufacturing, reaction:data->activities->reaction')
    .order('_key')
    .range(from, from + PAGE_SIZE - 1)
  if (error) throw new Error(`blueprint-boms: reading sde_blueprints failed: ${error.message}`)
  acc.push(...data)
  return data.length < PAGE_SIZE ? acc : readBlueprints(from + PAGE_SIZE, acc)
}

// One row of sde_blueprints → one recipe per product of each activity, with
// the category left for later.
const rowRecipes = (row) =>
  chain(
    (activity) =>
      (Array.isArray(row[activity]?.products) ? row[activity].products : []).map((p) => ({
        blueprintTypeId: Number(row._key),
        activity,
        productTypeId: Number(p.typeID),
        productQuantity: Number(p.quantity),
        categoryId: null,
        materials: (row[activity].materials ?? []).map((m) => ({
          typeId: Number(m.typeID),
          quantity: Number(m.quantity),
        })),
      })),
    ACTIVITIES
  )

// type id → { categoryId, metaGroupId } for the published types among ids.
const readTypes = async (ids) => {
  const found = new Map()
  await forEachSequential(splitEvery(ID_CHUNK, ids), async (chunk) => {
    const { data, error } = await sudoSupabase
      .from('sde_published_type')
      .select('type_id, category_id, meta_group_id')
      .in('type_id', chunk)
    if (error) throw new Error(`blueprint-boms: reading sde_published_type failed: ${error.message}`)
    data.forEach((t) =>
      found.set(Number(t.type_id), {
        categoryId: t.category_id == null ? null : Number(t.category_id),
        metaGroupId: t.meta_group_id == null ? null : Number(t.meta_group_id),
      })
    )
  })
  return found
}

const latestCompletedBuild = async () => {
  const { data, error } = await sudoSupabase
    .from('sde_mirror_state')
    .select('build_number')
    .not('completed_at', 'is', null)
    .order('build_number', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`blueprint-boms: reading sde_mirror_state failed: ${error.message}`)
  return data?.build_number ?? 0
}

/** @param {{ build?: number }} [opts] */
export const runBlueprintBoms = async ({ build } = {}) => {
  const sdeBuild = build ?? (await latestCompletedBuild())
  const bare = chain(rowRecipes, await readBlueprints())
  const types = await readTypes([...new Set(bare.map((r) => r.productTypeId))])
  const recipes = bare.map((r) => ({ ...r, categoryId: types.get(r.productTypeId)?.categoryId ?? null }))
  const metaGroups = new Map([...types].map(([id, t]) => [id, t.metaGroupId]))
  const byProduct = recipesByProduct(recipes)
  const roots = techTwoShipRecipes(recipes, metaGroups)
  const updatedAt = new Date().toISOString()
  const rows = roots.map((root) => ({
    blueprint_type_id: root.blueprintTypeId,
    product_type_id: root.productTypeId,
    data: bomBlob(root, byProduct),
    sde_build: sdeBuild,
    updated_at: updatedAt,
  }))
  // A refusal to write nothing: an empty listing means the mirror is broken,
  // and the sweep below would empty the table.
  if (rows.length === 0) throw new Error('blueprint-boms: no Tech II ship blueprints found')
  await forEachSequential(splitEvery(WRITE_CHUNK, rows), async (chunk) => {
    const { error } = await writeWithSchemaRetry('blueprint_bom', () =>
      sudoSupabase.from('blueprint_bom').upsert(chunk, { onConflict: 'blueprint_type_id' })
    )
    if (error) throw new Error(`blueprint-boms: upsert failed: ${error.message}`)
  })
  // A blueprint gone from this build loses its row.
  const { error } = await sudoSupabase.from('blueprint_bom').delete().neq('sde_build', sdeBuild)
  if (error) throw new Error(`blueprint-boms: stale sweep failed: ${error.message}`)
  const distinct = rows.reduce((n, r) => n + r.data.boms.length, 0)
  console.log(`blueprint-boms: ${rows.length} blueprints, ${distinct} distinct BOMs at sde_build ${sdeBuild}`)
  return { blueprints: rows.length, boms: distinct, build: sdeBuild }
}

cli(import.meta.url, 'blueprint-boms', () => runBlueprintBoms())
