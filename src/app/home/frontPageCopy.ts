// The stored copy of the front page's live numbers: the latest manufacturing
// and reaction index of each featured system on the map, the 90-day ranking
// of the list under it, and the 7-day history of the listed systems. The front page is what a visitor
// lands on, so it must show in under 500 ms (the owner's rule, 2026-12-08);
// the copy lives in Next's data cache, the pattern of
// src/app/industry/project/visitorCopy.ts. Everyone sees the same copy: it
// holds only public ESI data.
//
// A copy older than STALE_SECONDS is served and made again after the answer.
// The indices move once an hour (industry-systems), so five minutes behind is
// as good as live. A read that fails is never stored (withReadCheck): the old
// copy stays, and with no copy at all the page draws the map with no figures.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'
import { cache } from 'react'

import { withReadCheck } from '@/utils/supabase/readCheck'
import { timedSupabaseFetch } from '@/utils/supabase/timedFetch'

import { fetchLatestSystemIndexes, fetchSystemIndexHistory } from '../structure/industryIndex'
import { createServiceClient } from '@/utils/supabase/service'

import { busiestSystems, featuredSystemIDs, HOME_SYSTEM_ID, type IndexTable } from './model'
import regionMapJson from './regionMap.json'
import { HIDDEN_SYSTEM_IDS, withoutSystems, type RegionMap } from './regionLayout'

export const regionMap = withoutSystems(regionMapJson as RegionMap, HIDDEN_SYSTEM_IDS)

export type Series = { manufacturing: number[]; reaction: number[] }

export type FrontPageCopy = {
  // recorded_at of the snapshot the figures come from.
  recordedAt: string | null
  indexes: IndexTable
  // Each featured system's manufacturing and reaction index averaged over the
  // daily highs of the last RANKING_DAYS days: what orders the list.
  ranking: IndexTable
  history: Record<number, Series>
}

const STALE_SECONDS = 300
// The ranking reads ~110k index rows (5 s cold), and a day's high moves the
// average of 90 days very little, so it is kept six hours.
const RANKING_DAYS = 90
const RANKING_STALE_SECONDS = 6 * 3600
const HISTORY_DAYS = 7
const HISTORY_BUCKET_HOURS = 6
// The data cache outlives a deployment: add 1 when FrontPageCopy changes.
const SHAPE = 'v2'

// A public read: the index tables are world-readable, so the anon key, with
// no session. Labelled so a slow read shows as `home.*` in Server-Timing.
let client: SupabaseClient | null = null
const publicClient = (): SupabaseClient => {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_KEY
  if (!url || !key) throw new Error('front page: missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY')
  client = createClient(url, key, {
    global: { fetch: timedSupabaseFetch('home') },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

const latestRecordedAt = async (supabase: SupabaseClient): Promise<string | null> => {
  const { data } = await supabase
    .from('industry_system_index')
    .select('recorded_at')
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return data?.recorded_at ?? null
}

type RankingRow = { system_id: number; manufacturing: number | null; reaction: number | null }

// The service role, for its longer statement time-out: a cold read runs past
// the anon role's 3 s. The function reads only public index data.
const readRanking = async (): Promise<IndexTable> => {
  const { data, error } = await createServiceClient().rpc('industry_index_daily_high', {
    p_system_ids: featuredSystemIDs(regionMap),
    p_days: RANKING_DAYS,
  })
  if (error) throw new Error(`[front page] the ranking was not read: ${error.message}`)
  return Object.fromEntries(
    ((data ?? []) as RankingRow[]).map((r) => [
      Number(r.system_id),
      {
        manufacturing: r.manufacturing == null ? null : Number(r.manufacturing),
        reaction: r.reaction == null ? null : Number(r.reaction),
      },
    ])
  )
}

const buildRanking = async (): Promise<IndexTable> => {
  const { value, failed } = await withReadCheck(readRanking)
  if (failed) throw new Error('[front page] the ranking was not made: a read failed')
  return value
}

const storedRanking = unstable_cache(
  Object.assign(buildRanking, { toString: () => 'front-page-ranking' }),
  ['front-page-ranking', SHAPE],
  { tags: ['front-page'], revalidate: RANKING_STALE_SECONDS }
)

// With no ranking (the first read failed), the list ranks by today's figures.
const rankingOrNone = async (): Promise<IndexTable> => {
  try {
    return await storedRanking()
  } catch (error) {
    console.error((error as Error).message)
    return {}
  }
}

const readAll = async (): Promise<FrontPageCopy> => {
  const supabase = publicClient()
  const ids = featuredSystemIDs(regionMap)
  // The helpers take the server client's type; the anon client is the same
  // class with no session.
  const asServer = supabase as unknown as Parameters<typeof fetchLatestSystemIndexes>[0]
  const [recordedAt, latest, ranking] = await Promise.all([
    latestRecordedAt(supabase),
    fetchLatestSystemIndexes(asServer, ids),
    rankingOrNone(),
  ])
  const indexes: IndexTable = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        manufacturing: latest.get(id)?.get('manufacturing') ?? null,
        reaction: latest.get(id)?.get('reaction') ?? null,
      },
    ])
  )
  const rows = busiestSystems(regionMap, indexes, ranking)
  const histories = await fetchSystemIndexHistory(
    asServer,
    rows.map((row) => row.systemID),
    { days: HISTORY_DAYS, bucketHours: HISTORY_BUCKET_HOURS }
  )
  const history: Record<number, Series> = Object.fromEntries(
    rows.map((row) => [
      row.systemID,
      {
        manufacturing: histories.get(row.systemID)?.get('manufacturing')?.values ?? [],
        reaction: histories.get(row.systemID)?.get('reaction')?.values ?? [],
      },
    ])
  )
  return { recordedAt, indexes, ranking, history }
}

const build = async (): Promise<FrontPageCopy> => {
  const { value, failed } = await withReadCheck(readAll)
  if (failed) throw new Error('[front page] the copy was not made: a read failed')
  return value
}

// A fixed function text, so the cache key is the same in every bundle and
// build (see withFixedText in the project page's visitorCopy.ts).
const stored = unstable_cache(Object.assign(build, { toString: () => 'front-page-copy' }), ['front-page-copy', SHAPE], {
  tags: ['front-page'],
  revalidate: STALE_SECONDS,
})

export const EMPTY_COPY: FrontPageCopy = { recordedAt: null, indexes: {}, ranking: {}, history: {} }

export const readFrontPageCopy = cache(async (): Promise<FrontPageCopy> => {
  try {
    return await stored()
  } catch (error) {
    console.error((error as Error).message)
    return EMPTY_COPY
  }
})

export { HOME_SYSTEM_ID }
