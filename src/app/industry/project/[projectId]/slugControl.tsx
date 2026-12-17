'use client'
// The owner's slugs of a project, its readable addresses (../slug.ts,
// ../slugList.ts): a field to add one, and every slug the project has, most
// recently used first, in SLUG_SLOTS slots (more rows when there are more).
// The added slug is the canonical address; the old ones keep working. Once
// the slots are full, the last row is the one the next slug pushes off, so it
// is drawn faint. With no slug, the field holds one made from the name. On
// success the action sends the browser to the page at its new address.
import { range } from 'ramda'
import { useState, useTransition } from 'react'

import { removeProjectSlug, setProjectSlug } from '../actions'
import styles from '../project.module.css'
import { parseSlug, SLUG_MAX, slugOf } from '../slug'
import { slugSlots, usedAgo, type ProjectSlug } from '../slugList'

type SlugControlProps = {
  projectId: string
  name: string
  slug: string | null
  slugs: readonly ProjectSlug[]
  now: number
}

export const SlugControl = ({ projectId, name, slug, slugs, now }: SlugControlProps) => {
  const [draft, setDraft] = useState(slugs.length === 0 ? slugOf(name) : '')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const run = (action: () => Promise<{ error?: string } | undefined>) =>
    startTransition(async () => {
      setError(null)
      const result = await action()
      if (result?.error) setError(result.error)
    })

  const save = (formData: FormData) => run(() => setProjectSlug(projectId, formData))
  const remove = (gone: string) => () => run(() => removeProjectSlug(projectId, gone))

  const parsed = parseSlug(draft)
  const nothingNew = parsed == null || parsed === slug
  const { rows, empty } = slugSlots(slugs, slug)

  return (
    <div className={styles.slugBlock}>
      <form action={save} className={`${styles.controls} ${styles.slugForm}`}>
        <label htmlFor="project-slug">slug</label>
        <span className={styles.slugInput}>
          <span className={styles.slugPrefix}>/industry/project/</span>
          <input
            id="project-slug"
            name="slug"
            type="text"
            maxLength={SLUG_MAX}
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </span>
        <button type="submit" disabled={pending || nothingNew}>
          add
        </button>
        {error ? (
          <span role="status" className={styles.error}>
            {error}
          </span>
        ) : null}
      </form>
      <ol className={styles.slugList}>
        {rows.map((r) => (
          <li
            key={r.slug}
            className={`${styles.slugRow} ${r.next ? styles.slugNext : ''}`}
            title={r.next ? 'the next slug added pushes this one off' : undefined}
          >
            <a className={styles.slugName} href={`/industry/project/${r.slug}`}>
              {r.slug}
            </a>
            {r.canonical ? <span className={styles.slugCurrent}>current</span> : null}
            <span className={styles.slugUsed}>{usedAgo(r.lastUsedAt, now)}</span>
            <button
              type="button"
              className="quiet"
              aria-label={`take off ${r.slug}`}
              disabled={pending}
              onClick={remove(r.slug)}
            >
              ×
            </button>
          </li>
        ))}
        {range(0, empty).map((i) => (
          <li key={`empty-${i}`} className={`${styles.slugRow} ${styles.slugEmpty}`} aria-hidden="true" />
        ))}
      </ol>
    </div>
  )
}
