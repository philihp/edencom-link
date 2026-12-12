// The stored copy of the front page's live numbers: the latest manufacturing
// and reaction index of each featured system on the map, and the 7-day
// history of the "Cheaper than home" rows. The front page is what a visitor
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
import { cheaperThanHome, featuredSystemIDs, HOME_SYSTEM_ID, type IndexTable } from './model'
import regionMapJson from './regionMap.json'
import type { RegionMap } from './regionLayout'

export const regionMap = regionMapJson as RegionMap

export type Series = { manufacturing: number[]; reaction: number[] }

export type FrontPageCopy = {
  // recorded_at of the snapshot the figures come from.
  recordedAt: string | null
  indexes: IndexTable
  history: Record<number, Series>
}

const STALE_SECONDS = 300
const HISTORY_DAYS = 7
const HISTORY_BUCKET_HOURS = 6
// The data cache outlives a deployment: add 1 when FrontPageCopy changes.
const SHAPE = 'v1'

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

const readAll = async (): Promise<FrontPageCopy> => {
  const supabase = publicClient()
  const ids = featuredSystemIDs(regionMap)
  // The helpers take the server client's type; the anon client is the same
  // class with no session.
  const asServer = supabase as unknown as Parameters<typeof fetchLatestSystemIndexes>[0]
  const [recordedAt, latest] = await Promise.all([latestRecordedAt(supabase), fetchLatestSystemIndexes(asServer, ids)])
  const indexes: IndexTable = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        manufacturing: latest.get(id)?.get('manufacturing') ?? null,
        reaction: latest.get(id)?.get('reaction') ?? null,
      },
    ])
  )
  const rows = cheaperThanHome(regionMap, indexes)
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
  return { recordedAt, indexes, history }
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

export const EMPTY_COPY: FrontPageCopy = { recordedAt: null, indexes: {}, history: {} }

export const readFrontPageCopy = cache(async (): Promise<FrontPageCopy> => {
  try {
    return await stored()
  } catch (error) {
    console.error((error as Error).message)
    return EMPTY_COPY
  }
})

export { HOME_SYSTEM_ID }
