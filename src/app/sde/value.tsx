import Link from 'next/link'

import { englishOf, targetOf } from './explorer'
import styles from './sde.module.css'

type Props = { field: string; value: unknown; tables: ReadonlySet<string> }

const idLink = (field: string, id: number, tables: ReadonlySet<string>) => {
  const target = targetOf(field, id, tables)
  return target ? <Link href={`/sde/${target}#${id}`}>{id}</Link> : String(id)
}

// One field of a row. A field that names another table's id links there; a
// name in every language shows its English text; an object or a list opens
// into its parts, each field linked by the same rule.
export const Value = ({ field, value, tables }: Props) => {
  if (value == null) return null
  if (typeof value === 'number') return Number.isInteger(value) ? idLink(field, value, tables) : String(value)
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v !== 'object' || v == null)) {
      return (
        <span className={styles.list}>
          {value.map((v, i) => (
            <span key={i}>
              <Value field={field} value={v} tables={tables} />
            </span>
          ))}
        </span>
      )
    }
    return (
      <ol className={styles.nested} start={0}>
        {value.map((v, i) => (
          <li key={i}>
            <Value field={field} value={v} tables={tables} />
          </li>
        ))}
      </ol>
    )
  }
  const record = value as Record<string, unknown>
  const english = englishOf(record)
  if (english != null) return english
  return (
    <dl className={styles.nested}>
      {Object.entries(record).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>
            <Value field={k} value={v} tables={tables} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
