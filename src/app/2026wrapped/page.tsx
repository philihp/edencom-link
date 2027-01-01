import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'

import type { WrappedIndexCell } from '@/wrapped/doc'

import { resolveViewer, WRAPPED_PATH } from './access'
import { loadIndex, openableSlugs } from './data'
import { indexGate } from './gate'
import { EmojiTable, left, num, right, Section, Table } from './parts'
import { GiceGate } from './signIn'
import styles from './wrapped.module.css'

// Posting Wrapped 2026, the board-wide page: the top 20 posters of each month,
// the records, the forum's most popular emoji and the table of every poster
// with a page (docs/posting-wrapped.md).
//
// MEMBERS ONLY. It names every member with ten or more posts, so it is shown
// only to an account with a GICE sign-in behind it; everyone else gets the
// GICE link. A name is a LINK only where this viewer can open the page — their
// own, and pages whose owners shared them with this viewer — so the list never
// sends anyone to a page they cannot open.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Posting Wrapped 2026',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

const WrappedIndexPage = async () => {
  const { viewer, supabase } = await resolveViewer()
  const gate = indexGate(viewer)
  if (gate.kind !== 'show' || !viewer) return <GiceGate gate={gate} next={WRAPPED_PATH} />

  const doc = await loadIndex()
  if (!doc) notFound()
  const { own, open } = await openableSlugs(viewer, supabase)

  const name = ({ slug, name }: Pick<WrappedIndexCell, 'slug' | 'name'>): ReactNode =>
    open.has(slug) ? <Link href={`${WRAPPED_PATH}/${slug}`}>{name}</Link> : name
  const rank = Array.from({ length: Math.max(0, ...doc.topOfEach.map((col) => col.length)) }, (_, r) => r)

  return (
    <>
      <h1>Posting Wrapped {doc.period}</h1>
      <p>
        {num(doc.posters)} members posted in {doc.period}. The <b>{num(doc.all.length)}</b> with {doc.minPosts} or more
        posts have a page.
      </p>
      <p className={styles.own}>
        {own ? (
          <Link href={`${WRAPPED_PATH}/${own}`}>
            <b>Open your own page</b>
          </Link>
        ) : (
          `You have no page: it takes ${doc.minPosts} or more posts in ${doc.period}.`
        )}
      </p>
      <p className={styles.note}>
        Every page is its owner’s alone until they share it. A name below is a link only when that page is yours or was
        shared with you.
      </p>

      <Section title="Posts, top 20 of each month">
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th />
                {doc.months.map((m) => (
                  <th key={m} colSpan={2}>
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rank.map((r) => (
                <tr key={r}>
                  <td className={styles.num}>
                    <b>{r + 1}</b>
                  </td>
                  {doc.topOfEach.flatMap((col, m) => {
                    const cell = col[r]
                    return cell
                      ? [
                          <td key={`${m}n`} className={styles.tight}>
                            {name(cell)}
                          </td>,
                          <td key={`${m}p`} className={styles.num}>
                            {num(cell.posts)}
                          </td>,
                        ]
                      : [<td key={`${m}n`} />, <td key={`${m}p`} />]
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Records">
        <Table
          head={['Record', 'Poster', '']}
          rows={doc.records.map((r) => [left(r.label), left(name(r)), right(r.value)])}
        />
      </Section>

      <Section
        title="Most popular emoji"
        note="Over every post of the period. The forum's own smilies are pictures and are not in the archive."
      >
        <EmojiTable xs={doc.emoji} />
      </Section>

      <Section title={`All posters with ${doc.minPosts} or more posts`}>
        <div className={styles.scroll}>
          <Table
            head={[
              'Place',
              'Poster',
              'Posts',
              'Words',
              'Different words',
              'Favorite section',
              'Peak hour',
              'Emoji',
              'Signature word',
            ]}
            rows={doc.all.map((e) => [
              right(num(e.place)),
              left(name(e)),
              right(num(e.posts)),
              right(num(e.words)),
              right(num(e.vocabulary)),
              left(e.board),
              right(`${String(e.peakHour).padStart(2, '0')}:00`),
              left(e.emoji),
              left(e.signature),
            ])}
          />
        </div>
      </Section>

      <p className={styles.note}>
        Made {doc.builtAt} from a partial archive of the members’ forum. Counts are lower bounds. Times are EVE time
        (UTC). {doc.matched} of quotes were matched to the post they quote. Members only.
      </p>
    </>
  )
}
export default WrappedIndexPage
