import Link from 'next/link'

import { createClient } from '@/utils/supabase/server'

import { establishedUser } from './account/lib/establishedUser'
import { register } from './character/actions'
import { readFrontPageCopy, regionMap } from './home/frontPageCopy'
import { busiestSystems, formatPercent, HOME_SYSTEM_ID, sparklinePoints } from './home/model'
import { RegionMapView } from './home/regionMapView'
import styles from './home/home.module.css'

// The cards: one per part of the site, in the goon voice (the owner's words
// for structures, fittings and Aura MCP, 2026-12-12).
const CARDS = [
  { title: 'assets', href: '/asset', body: 'Find the thing you swore was in the other hangar.' },
  { title: 'industry', href: '/industry', body: 'Every job, every slot, and what it really earns. Brace yourself.' },
  {
    title: 'market',
    href: '/market',
    body: 'Every order on every alt, without logging in eleven times like a pubbie.',
  },
  { title: 'structures', href: '/structure', body: 'Fuel, rigs, and local indexes. Logistics wins wars.' },
  { title: 'fittings', href: '/fitting', body: 'Go past the CCP limit of 500 saved fits. Hoard like you mean it.' },
  {
    title: 'aura mcp',
    href: '/mcp-server',
    body: 'Connect your ESI to Claude and ChatGPT. Let the robot do the spreadsheet.',
  },
  {
    title: 'links',
    beta: true,
    href: '/link',
    body: 'Save a query, share the answer. Spreadsheets in space, as intended.',
  },
  { title: 'blueprint', href: '/blueprint', body: 'Show off your BPO trophy case to the poors.' },
]

const SPARK_W = 84
const SPARK_H = 22

const Spark = ({ values, className }: { values: number[]; className: string }) => {
  const points = sparklinePoints(values, SPARK_W, SPARK_H)
  return (
    <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className={styles.spark} aria-hidden>
      <line x1={0} y1={SPARK_H / 2} x2={SPARK_W} y2={SPARK_H / 2} className={styles.sparkMid} />
      {points ? <polyline points={points} className={className} /> : null}
    </svg>
  )
}

const utcTime = (iso: string): string => `${iso.slice(11, 16)} UTC`

const Home = async () => {
  const supabase = await createClient()
  const [user, copy] = await Promise.all([establishedUser(supabase), readFrontPageCopy()])
  const home = copy.indexes[HOME_SYSTEM_ID]?.manufacturing ?? null
  const rows = busiestSystems(regionMap, copy.indexes, copy.ranking)

  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <h1 className={styles.headline}>
          Home is where the index is <span className={styles.headlineValue}>{formatPercent(home)}</span>.
        </h1>
        {user ? (
          <div className={styles.actions}>
            <Link href="/asset" className={styles.primary}>
              Open your assets
            </Link>
            <Link href="/account/registrations" className={styles.secondary}>
              Add a character
            </Link>
          </div>
        ) : (
          <form className={styles.actions}>
            <button formAction={register} className={styles.primary}>
              Add a character
            </button>
            <Link href="/account/login" className={styles.secondary}>
              Sign in
            </Link>
          </form>
        )}
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Insmother</h2>
          <span className={styles.legend}>
            <span className={styles.legendItem}>
              <span className={`${styles.swatch} ${styles.swatchManufacturing}`} />
              manufacturing
            </span>
            <span className={styles.legendItem}>
              <span className={`${styles.swatch} ${styles.swatchReaction}`} />
              reaction
            </span>
            {copy.recordedAt ? (
              <span className={styles.legendItem}>
                <span className={styles.live} />
                {utcTime(copy.recordedAt)}
              </span>
            ) : null}
          </span>
        </div>
        <RegionMapView map={regionMap} indexes={copy.indexes} />
      </section>

      <div className={styles.lower}>
        {rows.length > 0 ? (
          <section className={`${styles.panel} ${styles.busiest}`}>
            <div className={styles.panelHead}>
              <h2 className={styles.panelTitle}>Busiest systems</h2>
            </div>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">system</th>
                  <th scope="col" className={styles.num}>
                    manufacturing
                  </th>
                  <th scope="col" className={styles.num}>
                    reaction
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.systemID}>
                    <th scope="row">{row.name}</th>
                    <td>
                      <span className={styles.cell}>
                        <Spark
                          values={copy.history[row.systemID]?.manufacturing ?? []}
                          className={styles.sparkManufacturing}
                        />
                        <span className={styles.value}>{formatPercent(row.manufacturing)}</span>
                      </span>
                    </td>
                    <td>
                      <span className={styles.cell}>
                        <Spark values={copy.history[row.systemID]?.reaction ?? []} className={styles.sparkReaction} />
                        <span className={styles.value}>{formatPercent(row.reaction)}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}

        <nav className={styles.cards} aria-label="What is here">
          {CARDS.map(({ title, href, body, beta }) => (
            <Link key={title} href={href} className={styles.card}>
              <span className={styles.cardTitle}>
                {title}
                {beta ? <sup className={styles.beta}>beta</sup> : null}
              </span>
              <span className={styles.cardBody}>{body}</span>
            </Link>
          ))}
        </nav>
      </div>

      <figure className={styles.quote}>
        <blockquote className={styles.quoteText}>“This is a very good app and you should use it.”</blockquote>
        <figcaption className={styles.quoteAttribution}>Sir Cuddles, GoonWaffe</figcaption>
      </figure>
    </main>
  )
}

export default Home
