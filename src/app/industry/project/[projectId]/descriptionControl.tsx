'use client'
// The owner's field for the markdown description of a project.
import { useState, useTransition } from 'react'

import { describeProject } from '../actions'
import { DESCRIPTION_MAX } from '../bill'
import styles from '../project.module.css'

type DescriptionControlProps = { projectId: string; description: string | null }

export const DescriptionControl = ({ projectId, description }: DescriptionControlProps) => {
  const saved = description ?? ''
  const [draft, setDraft] = useState(saved)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const save = (formData: FormData) =>
    startTransition(async () => {
      setMessage(null)
      const result = await describeProject(projectId, formData)
      setMessage(result.error ? { ok: false, text: result.error } : { ok: true, text: result.ok ?? 'Saved.' })
    })

  return (
    <form action={save} className={styles.descriptionForm}>
      <label htmlFor="project-description">description</label>
      <textarea
        id="project-description"
        name="description"
        rows={5}
        maxLength={DESCRIPTION_MAX}
        placeholder="markdown"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className={styles.descriptionActions}>
        <button type="submit" disabled={pending || draft.trim() === saved.trim()}>
          save
        </button>
        {message ? (
          <span role="status" className={message.ok ? styles.note : styles.error}>
            {message.text}
          </span>
        ) : null}
      </div>
    </form>
  )
}
