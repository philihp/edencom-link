import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import retro from '../../retro.module.css'
import { columnsOf, keyTargetOf, PAGE_SIZE, pageOf } from '../explorer'
import { findMirrorTable, listMirrorTables, readPage } from '../load'
import styles from '../sde.module.css'
import { Value } from '../value'
import { Seek } from './seek'

type Props = {
  params: Promise<{ table: string }>
  searchParams: Promise<{ page?: string }>
}

export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({
  title: `SDE ${(await params).table}`,
})

const PageLink = ({ slug, page, on, children }: { slug: string; page: number; on: boolean; children: string }) =>
  on ? <Link href={`/sde/${slug}?page=${page}`}>{children}</Link> : <span className={styles.off}>{children}</span>

export default async function SdeTable({ params, searchParams }: Props) {
  const { table: slugParam } = await params
  const table = await findMirrorTable(decodeURIComponent(slugParam))
  if (!table) notFound()
  const { slug } = table
  const tables = new Set((await listMirrorTables()).map((t) => t.slug))
  const asked = pageOf((await searchParams).page, Number.MAX_SAFE_INTEGER)
  const first = await readPage(table.table, asked)
  const pages = Math.max(1, Math.ceil(first.count / PAGE_SIZE))
  const page = Math.min(asked, pages)
  const { rows, count } = page === asked ? first : await readPage(table.table, page)
  const columns = columnsOf(rows.map((r) => r.data))
  const keyTarget = keyTargetOf(slug, tables)

  return (
    <main>
      <h1>
        <Link href="/sde">SDE</Link> / {slug}
      </h1>
      <Seek slug={slug} page={page} />
      <div className={styles.wrap}>
        <table className={`${retro.retro} ${styles.table}`}>
          <thead>
            <tr>
              <th>_key</th>
              {columns.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={String(row._key)} id={String(row._key)}>
                <td className={styles.key}>
                  {keyTarget ? <Link href={`/sde/${keyTarget}#${row._key}`}>{row._key}</Link> : row._key}
                </td>
                {columns.map((c) => (
                  <td key={c}>
                    <Value field={c} value={row.data[c]} tables={tables} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className={styles.pager}>
        <PageLink slug={slug} page={1} on={page > 1}>
          « First
        </PageLink>
        <PageLink slug={slug} page={page - 1} on={page > 1}>
          ‹ Prev
        </PageLink>
        <span>
          Page {page} of {pages} · {count.toLocaleString('en-US')} rows
        </span>
        <PageLink slug={slug} page={page + 1} on={page < pages}>
          Next ›
        </PageLink>
        <PageLink slug={slug} page={pages} on={page < pages}>
          Last »
        </PageLink>
      </nav>
    </main>
  )
}
