import { sudoSupabase } from '../supabase.js'
import { cli } from './lib.js'

const TAG = 'heartbeat-archive'

// heartbeat keeps the runs of the last 8 days and the latest run of each job for
// each owner; every other run moves to the thin heartbeat_archive (migration
// 20270102013211). heartbeat_archive_sweep() does the move in one transaction
// and answers how many rows moved. A night moves about one day of runs.
export const runHeartbeatArchive = async () => {
  const { data, error } = await sudoSupabase.rpc('heartbeat_archive_sweep')
  if (error) throw new Error(`[${TAG}] sweep failed: ${error.message}`)
  console.log(`[${TAG}] moved=${data ?? 0}`)
}

cli(import.meta.url, TAG, runHeartbeatArchive)
