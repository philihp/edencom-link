import { randomUUID } from 'node:crypto'

import { corpAssets } from '../esi.js'
import { sudoSupabase } from '../supabase.js'
import { foldPages, rigRows, sightRigs, stageRows } from './corpAssetPages.js'
import { STUB_STRUCTURE_ID_BASE } from './gezSheet.js'
import { cli, forEachCorporation, recordReassembly, refreshAssetSummary, writeWithSchemaRetry } from './lib.js'
import { recordAssetValue } from './assetValues.js'
import { recordProjectStock } from './projectStock.js'

const TAG = 'corp-assets'
export const SCOPE = 'esi-assets.read_corporation_assets.v1'

// GET /corporations/{id}/assets/ → corp_asset_version (SCD type 2) and
// corp_structure_rig. ESI has no dedicated structure-fitting endpoint; rigs come
// from this same assets pull as items whose location_id is one of our structures
// and whose location_flag is a RigSlot.
//
// The listing is never whole in memory (docs/corp-assets-stream.md): each page
// goes to corp_asset_stage as it arrives, and the database compares the staged
// run with the open rows after the last page.

// Send one page to the staging table. Through writeWithSchemaRetry for the
// deploy that first ships the table, like the claim functions.
const stagePage = async (runId, offset, page) => {
  if (page.length === 0) return
  const { error } = await writeWithSchemaRetry('corp_asset_stage', () =>
    sudoSupabase.from('corp_asset_stage').insert(stageRows(runId, offset, page))
  )
  if (error) throw error
}

// Drop the pages of a run that will not be reconciled. Best-effort: no later run
// can read them (each pull has its own run_id), and the reconcile deletes what
// is more than a day old.
const discardStage = async (runId) => {
  const { error } = await sudoSupabase.from('corp_asset_stage').delete().eq('run_id', runId)
  if (error) console.warn(`[${TAG}] staged rows of run ${runId} not deleted: ${error.message}`)
}

// Reconcile the staged listing against the corp's current (open) rows in
// corp_asset_version, the same SCD-2 rules the character-assets job applies in
// memory: unchanged items are left alone, changed items close their old row and
// open a new one, and vanished items are closed. A close stamps valid_until with
// this run's clock; an open row's valid_until is its debut, and "last seen" is
// the corp's corp-assets heartbeat (see the character twin for why the per-row
// touch went).
//
// `staged` is the number of rows this run sent. The function refuses the run if
// the table does not hold all of them, so a lost page never reads as items that
// left the hangar.
const reconcile = async (corporation_id, runId, staged) => {
  const now = new Date().toISOString()
  const { data, error } = await writeWithSchemaRetry('corp_asset_reconcile', () =>
    sudoSupabase.rpc('corp_asset_reconcile', {
      p_run_id: runId,
      p_corporation_id: corporation_id,
      p_rows: staged,
      p_now: now,
    })
  )
  if (error) throw error
  return { ...data, reconciledAt: now }
}

// The whole pull: stage every page, then reconcile. The reconcile runs only
// after the last page is stored, so a pull that fails on the way closes nothing.
const pullAndReconcile = async (access_token, corporation_id, structureIds) => {
  const runId = randomUUID()
  try {
    const { staged, rigs } = await foldPages(
      async (acc, page) => {
        await stagePage(runId, acc.staged, page)
        return { staged: acc.staged + page.length, rigs: sightRigs(structureIds, acc.rigs, page) }
      },
      { staged: 0, rigs: [] },
      (page) => corpAssets(access_token, corporation_id, page)
    )
    return { staged, rigs, ...(await reconcile(corporation_id, runId, staged)) }
  } catch (e) {
    await discardStage(runId)
    throw e
  }
}

export const runCorpAssets = ({ registrationIds } = {}) =>
  forEachCorporation(TAG, { scope: SCOPE, registrationIds }, async ({ access_token, corporation_id, ctx }) => {
    const t0 = Date.now()

    // Our structures double as asset location_ids; only keep rigs fitted to them.
    const { data: ownStructures, error: ownErr } = await sudoSupabase
      .from('corp_structure')
      .select('structure_id')
      .eq('corporation_id', corporation_id)
    if (ownErr) throw ownErr
    const structureIds = new Set((ownStructures ?? []).map((s) => Number(s.structure_id)))

    const { staged, rigs, unchanged, opened, closed, changes, reconciledAt } = await pullAndReconcile(
      access_token,
      corporation_id,
      structureIds
    )
    console.log(
      `[${TAG}] ${ctx}: corp ${corporation_id} ${staged} asset(s); ${unchanged} unchanged, ${opened} opened, ${closed} closed`
    )

    // A repackaged hull's memory follows it into the hull assembled from it
    // (docs/ship-memory.md "Reassembly"); best-effort, after the claim has
    // opened the debut rows the carry writes against.
    await recordReassembly(TAG, { corporation_id }, changes, reconciledAt)

    // Today's point on the /asset valuation chart (docs/asset-valuation.md);
    // best-effort, after the claim so it values what this run saw.
    await recordAssetValue(TAG, { corporation_id })

    // The stock of the industry projects follows the stacks this run saw
    // (docs/industry-project/design.md, "Stock"); best-effort, after the claim.
    await recordProjectStock(TAG, { corporation_id })

    // Corp assets sit in the same /asset rollup as the character ones, and a
    // corp's holdings show on the page of every account with a character in it
    // — not just the one whose token ran this job. The function fans out to all
    // of them.
    await refreshAssetSummary('refresh_asset_location_summary_cache_for_corporation', {
      p_corporation_id: corporation_id,
    })

    const fitted = rigRows(corporation_id, new Date().toISOString(), rigs)

    // Replace this corp's rig rows wholesale so removed/swapped rigs don't linger
    // — all but the hand-imported stubs (importGezStructures.js), which no scan
    // will ever see.
    if (structureIds.size > 0) {
      const { error: delErr } = await sudoSupabase
        .from('corp_structure_rig')
        .delete()
        .eq('corporation_id', corporation_id)
        .lt('structure_id', STUB_STRUCTURE_ID_BASE)
      if (delErr) throw delErr
    }
    if (fitted.length > 0) {
      const { error: rigErr } = await sudoSupabase
        .from('corp_structure_rig')
        .upsert(fitted, { onConflict: 'structure_id,location_flag' })
      if (rigErr) throw rigErr
    }
    console.log(
      `[${TAG}] ${ctx}: corp ${corporation_id} stored ${fitted.length} structure rig(s) in ${Date.now() - t0}ms`
    )
  })

cli(import.meta.url, TAG, runCorpAssets)
