import Link from 'next/link'
import { map, reduce } from 'ramda'

import { esiScopes } from '@/app/character/scopes'

import { BarChart, LineChart, Meter, type Point } from './charts'
import styles from './growth.module.css'
import { characterBuckets, scopeRows, signInWays, summarize, weekly, type GrowthData, type Week } from './metrics'

// The growth page as drawn from what growth_metrics() answers.

const WEEKS = 26

const fmt = (n: number) => n.toLocaleString('en-US')
const pct = (x: number) => `${(100 * x).toFixed(x > 0 && x < 0.1 ? 1 : 0)}%`
const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const weekPoints = (weeks: Week[], value: (w: Week) => number, noun: string): Point[] =>
  map(
    (w) => ({
      label: shortDay(w.week),
      value: value(w),
      title: `Week of ${shortDay(w.week)}: ${fmt(value(w))} ${noun}`,
    }),
    weeks
  )

const Tile = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div className={styles.tile}>
    <div className={styles.tileLabel}>{label}</div>
    <div className={styles.tileValue}>{value}</div>
    {sub && <div className={styles.tileSub}>{sub}</div>}
  </div>
)

const GrowthView = ({ growth, today }: { growth: GrowthData; today: string }) => {
  const summary = summarize(growth.accounts, today)
  const weeks = weekly(growth, today, WEEKS)
  const buckets = characterBuckets(growth.accounts)
  const bucketMax = reduce((m, b) => Math.max(m, b.accounts), 0, buckets)
  const ways = signInWays(growth.accounts)
  const grants = scopeRows(growth.scopes, esiScopes, growth.tokens)

  return (
    <>
      <Link href="/account/settings/chancellor">&laquo; Chancellor</Link>

      <h1>Growth</h1>

      <div className={styles.tiles}>
        <Tile label="Accounts" value={fmt(summary.accounts)} sub={`${fmt(summary.withCharacters)} with a character`} />
        <Tile label="Characters" value={fmt(summary.characters)} sub={`${fmt(growth.tokens)} with a grant`} />
        <Tile
          label="Characters per account"
          value={summary.meanCharacters.toFixed(1)}
          sub={`median ${summary.medianCharacters}`}
        />
        <Tile label="New, 30 days" value={fmt(summary.new30)} />
        <Tile label="Signed in, 30 days" value={fmt(summary.active30)} />
      </div>

      <div className={styles.charts}>
        <section>
          <h2>Accounts</h2>
          <LineChart points={weekPoints(weeks, (w) => w.totalAccounts, 'accounts')} />
        </section>
        <section>
          <h2>New accounts</h2>
          <BarChart points={weekPoints(weeks, (w) => w.accounts, 'new accounts')} />
        </section>
        <section>
          <h2>New characters</h2>
          <BarChart points={weekPoints(weeks, (w) => w.characters, 'new characters')} />
        </section>
      </div>

      <div className={styles.charts}>
        <section>
          <h2>Characters per account</h2>
          <table className={styles.rows}>
            <thead>
              <tr>
                <th>Characters</th>
                <th className={styles.num}>Accounts</th>
              </tr>
            </thead>
            <tbody>
              {map(
                (b) => (
                  <tr key={b.label}>
                    <td>{b.label}</td>
                    <td className={styles.num}>
                      <Meter value={b.accounts} max={bucketMax} text={fmt(b.accounts)} />
                    </td>
                  </tr>
                ),
                buckets
              )}
            </tbody>
          </table>
        </section>
        <section>
          <h2>Sign-in</h2>
          <table className={styles.rows}>
            <thead>
              <tr>
                <th>Way</th>
                <th className={styles.num}>Accounts</th>
              </tr>
            </thead>
            <tbody>
              {map(
                (w) => (
                  <tr key={w.via}>
                    <td>{w.label}</td>
                    <td className={styles.num}>
                      <Meter value={w.accounts} max={summary.accounts} text={fmt(w.accounts)} />
                    </td>
                  </tr>
                ),
                ways
              )}
            </tbody>
          </table>
        </section>
      </div>

      <h2>Grants</h2>
      <table className={styles.rows}>
        <thead>
          <tr>
            <th>Grant</th>
            <th className={styles.num}>Characters</th>
            <th className={styles.num}>Accounts</th>
          </tr>
        </thead>
        <tbody>
          {map(
            (g) => (
              <tr key={g.scope}>
                <td>
                  {g.name}
                  {g.optIn && <span className={styles.tag}>opt-in</span>}
                  {!g.known && <span className={styles.tag}>no longer asked</span>}
                  <span className={styles.scope}>{g.scope}</span>
                </td>
                <td className={styles.num}>
                  <Meter
                    value={g.characters}
                    max={growth.tokens}
                    text={`${fmt(g.characters)} · ${pct(g.share)}`}
                    width={12}
                  />
                </td>
                <td className={styles.num}>{fmt(g.accounts)}</td>
              </tr>
            ),
            grants
          )}
        </tbody>
      </table>
    </>
  )
}

export default GrowthView
