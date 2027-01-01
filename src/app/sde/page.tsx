import type { Metadata } from 'next'
import Link from 'next/link'

import retro from '../retro.module.css'
import { listMirrorTables } from './load'

export const metadata: Metadata = { title: 'SDE' }

export default async function SdeIndex() {
  const tables = await listMirrorTables()
  return (
    <main>
      <h1>SDE</h1>
      <table className={retro.retro}>
        <thead>
          <tr>
            <th>Table</th>
            <th className={retro.num}>Rows</th>
          </tr>
        </thead>
        <tbody>
          {tables.map((t) => (
            <tr key={t.table}>
              <td>
                <Link href={`/sde/${t.slug}`}>{t.slug}</Link>
              </td>
              <td className={retro.num}>{t.estimatedRows.toLocaleString('en-US')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  )
}
