import type { SupabaseClient } from '@supabase/supabase-js'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { map } from 'ramda'

import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../account/lib/establishedUser'
import { DateTime } from '../DateTime'
import { fetchOwners } from '../owners'
import styles from './assets.module.css'
import { AssetsLanding } from './assetsLanding'
import { loadFolder } from './browser/load'
import { rootRef } from './browser/model'
import { fetchDirectorships } from '../structure/directors'
import { onlyAltCorps } from './valuation'
import { fetchValueRows } from './valueRows'

const AssetsPage = async () => {
  const supabase = await createClient()

  const user = await establishedUser(supabase)
  if (!user) {
    redirect('/')
  }

  // Kept as a child component so ./loading.tsx still covers the wait — it paints
  // the instant the link is clicked, rather than only once the server has
  // started responding, as an in-page Suspense fallback did. The buckets are no
  // longer expensive (see below), but the name-resolution pass behind them is
  // still several round trips.
  //
  // The client is handed down rather than made again so this runs against one
  // whose session is already resolved in memory.
  return <Locations supabase={supabase} />
}
export default AssetsPage

const Locations = async ({ supabase }: { supabase: SupabaseClient }) => {
  // A hangar can hold tens of thousands of nested items, and walking their
  // location_id chains is far too expensive to do per render — it was ~6.3s of
  // database time. The extract jobs now maintain that walk's result in
  // asset_location_summary_cache, so this is a small keyed read (0.2ms) and
  // joins the same batch as everything else the page needs.
  //
  // The valuation chart reads asset_value_day, one stored row per owner per
  // day that the same extracts write (docs/asset-valuation.md). It counts a
  // corporation only when a character of the user's directs it (an altcorp).
  const now = Date.now()
  const [root, owners, storedValues, directorships, { data: lastRun }, { data: mainCharacter }] = await Promise.all([
    loadFolder(supabase, rootRef),
    fetchOwners(supabase),
    fetchValueRows(supabase, now),
    // A corp-assets pull needs the Director role, so it is the proof.
    fetchDirectorships(supabase, 'corp-assets'),
    supabase
      .from('heartbeat')
      .select('ended_at, run_url')
      .eq('job', 'character-assets')
      .not('ended_at', 'is', null)
      .order('ended_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    // The corpses share page is keyed on a character id; link the signed-in
    // user to their own (their main character's), like the header used to.
    supabase
      .from('registration')
      .select('character_id')
      .order('is_main', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
  ])
  const mainCharacterId = mainCharacter?.character_id ?? null
  const values = onlyAltCorps(
    storedValues,
    map((d) => d.corporationId, directorships)
  )

  return (
    <>
      <AssetsLanding now={now} values={values} root={root} owners={owners}>
        {mainCharacterId != null && (
          <p className={styles.corpses}>
            <Link href={`/corpses/${mainCharacterId}`}>View frozen corpses</Link>
          </p>
        )}
      </AssetsLanding>
      <p className={styles.lastRun}>
        Assets last refreshed:{' '}
        {lastRun?.run_url ? (
          <a href={lastRun.run_url}>
            <DateTime value={lastRun.ended_at} fallback="never" />
          </a>
        ) : (
          <DateTime value={lastRun?.ended_at} fallback="never" />
        )}
      </p>
    </>
  )
}
