'use client'
// The owner's field for the slug of a project, its readable address
// (../slug.ts). With no slug, the field holds one made from the name. On
// success the action sends the browser to the page at its new address.
import { useState, useTransition } from 'react'

import { setProjectSlug } from '../actions'
import styles from '../project.module.css'
import { parseSlug, SLUG_MAX, slugOf } from '../slug'

type SlugControlProps = { projectId: string; name: string; slug: string | null }

export const SlugControl = ({ projectId, name, slug }: SlugControlProps) => {
  const saved = slug ?? ''
  const [draft, setDraft] = useState(slug ?? slugOf(name))
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const save = (formData: FormData) =>
    startTransition(async () => {
      setError(null)
      const result = await setProjectSlug(projectId, formData)
      if (result?.error) setError(result.error)
    })

  const unchanged = (parseSlug(draft) ?? '') === saved

  return (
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
      <button type="submit" disabled={pending || unchanged}>
        save
      </button>
      {error ? (
        <span role="status" className={styles.error}>
          {error}
        </span>
      ) : null}
    </form>
  )
}
