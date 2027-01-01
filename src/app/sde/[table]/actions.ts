'use server'

import { pageHolding, parseKey } from '../explorer'
import { findMirrorTable, hasNumericKey, rowsBefore } from '../load'

// The 1-based page of table `slug` that holds the row keyed `raw` (the URL
// hash), or null when the table or the row does not exist.
export const seekPage = async (slug: string, raw: string): Promise<number | null> => {
  const table = await findMirrorTable(slug)
  if (!table) return null
  const key = parseKey(raw, await hasNumericKey(table.table))
  if (key == null) return null
  const before = await rowsBefore(table.table, key)
  return before == null ? null : pageHolding(before)
}
