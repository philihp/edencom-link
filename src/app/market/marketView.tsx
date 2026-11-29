'use client'

import { useMemo } from 'react'

import { isTimeWindowDays } from '../timeWindow'
import { usePersist } from '../usePersist'
import { WindowSelect } from '../windowSelect'
import { onSide } from './aggregate'
import { MarketFlow, MarketOverview } from './marketOverview'
import type { LedgerNet } from './net'
import { RecentTrades } from './recentTrades'
import type { CounterpartyKind } from './shares'
import { DEFAULT_SIDE, parseSide, SIDE_COPY, SIDE_STORAGE_KEY, SIDES } from './sides'
import type { Side, Trade } from './trade'
import { DEFAULT_WINDOW_DAYS, WINDOW_STORAGE_KEY } from './windows'
import styles from './market.module.css'

type Character = {
  id: string
  name: string
}

type MarketViewProps = {
  // Server-anchored "now" (ISO) so every window calculation is stable across the
  // SSR/hydration boundary instead of drifting with each client render.
  now: string
  // Buys and sells. The tab bar picks the side the page shows.
  trades: Trade[]
  characters: Character[]
  // corporation_id → name, for our corporation trades in the table.
  corpNames: Record<number, string>
  // client_id → name, for the counterparty of each trade. An id that
  // universe_name does not know yet is not in the record, and the page shows
  // the raw id.
  counterpartyNames: Record<number, string>
  // client_id → character, corporation or alliance, for the image beside the
  // name. An id of unknown kind is not in the record and shows no image.
  counterpartyKinds: Record<number, CounterpartyKind>
  typeNamesPromise: Promise<Record<number, string>>
  // Sales net of fees (the `ledger` flag). Absent: the gate is shut, and the
  // page is what it was before. null: the ledger read failed.
  ledger?: LedgerNet | null
}

// Owns the page-level time window and the active tab. The dropdown floats to
// the right of the "Market" title. The ISK flow chart (both sides) comes next,
// and the tab bar under it picks sales or purchases. Both controls re-scope the overview tiles and the table below.
export const MarketView = ({
  now,
  trades,
  characters,
  corpNames,
  counterpartyNames,
  counterpartyKinds,
  typeNamesPromise,
  ledger,
}: MarketViewProps) => {
  const nowMs = Date.parse(now)

  const [side, setSide] = usePersist<Side>(SIDE_STORAGE_KEY, DEFAULT_SIDE, parseSide)
  const onActiveSide = useMemo(() => onSide(side)(trades), [side, trades])

  const [windowDays, setWindowDays] = usePersist<number>(WINDOW_STORAGE_KEY, DEFAULT_WINDOW_DAYS, (raw) => {
    const parsed = Number(raw)
    return isTimeWindowDays(parsed) ? parsed : undefined
  })

  return (
    <>
      <div className={styles.pageHeader}>
        <h1>Market</h1>
        <WindowSelect days={windowDays} onChange={setWindowDays} />
      </div>
      <MarketFlow now={nowMs} side={side} allTrades={trades} windowDays={windowDays} />
      <div role="tablist" aria-label="Trade side" className={styles.sideTabs}>
        {SIDES.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={side === s}
            className={side === s ? `${styles.sideTab} ${styles.sideTabActive}` : styles.sideTab}
            onClick={() => setSide(s)}
          >
            {SIDE_COPY[s].tab}
          </button>
        ))}
      </div>
      <MarketOverview
        now={nowMs}
        side={side}
        trades={onActiveSide}
        allTrades={trades}
        windowDays={windowDays}
        counterpartyNames={counterpartyNames}
        counterpartyKinds={counterpartyKinds}
        typeNamesPromise={typeNamesPromise}
        ledger={ledger}
      />
      <RecentTrades
        key={side}
        now={nowMs}
        side={side}
        trades={onActiveSide}
        characters={characters}
        corpNames={corpNames}
        counterpartyNames={counterpartyNames}
        typeNamesPromise={typeNamesPromise}
        windowDays={windowDays}
        ledger={ledger}
      />
    </>
  )
}
