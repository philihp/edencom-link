import type { Metadata } from 'next'
import Link from 'next/link'

import retro from '../retro.module.css'
import { SDE_TABLES } from './load'

export const metadata: Metadata = { title: 'SDE' }

export default function SdeIndex() {
  return (
    <main>
      <h1>SDE</h1>
      <table className={retro.retro}>
        <thead>
          <tr>
            <th>Table</th>
          </tr>
        </thead>
        <tbody>
          {SDE_TABLES.map((t) => (
            <tr key={t.table}>
              <td>
                <Link href={`/sde/${t.slug}`}>{t.slug}</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  )
}
