'use client'
// The owner's controls on a project page: rename, close or open again, and
// delete. Delete asks first, in a dialog, since it takes the bill with it.
import { useRef, useState, useTransition } from 'react'

import { deleteProject, renameProject, setProjectStatus, type ActionResult } from '../actions'
import { NAME_MAX } from '../bill'
import type { ProjectStatus } from '../load'
import styles from '../project.module.css'

type ProjectControlsProps = {
  projectId: string
  name: string
  status: ProjectStatus
}

export const ProjectControls = ({ projectId, name, status }: ProjectControlsProps) => {
  const deleteRef = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(name)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const run = (action: () => Promise<ActionResult | void>) =>
    startTransition(async () => {
      setMessage(null)
      const result = await action()
      if (result?.error) setMessage({ ok: false, text: result.error })
      else if (result?.ok) setMessage({ ok: true, text: result.ok })
    })

  const rename = (formData: FormData) => run(() => renameProject(projectId, formData))
  const toggle = () => run(() => setProjectStatus(projectId, status === 'open' ? 'done' : 'open'))
  // On success the action sends the browser to the list.
  const remove = () => run(() => deleteProject(projectId))

  return (
    <div className={styles.controls}>
      <form action={rename} className={styles.renameForm}>
        <label htmlFor="project-name">name</label>
        <input
          id="project-name"
          name="name"
          type="text"
          required
          maxLength={NAME_MAX}
          autoComplete="off"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" disabled={pending || draft.trim() === '' || draft.trim() === name}>
          rename
        </button>
      </form>
      {message ? (
        <span role="status" className={message.ok ? styles.note : styles.error}>
          {message.text}
        </span>
      ) : null}
      <span className={styles.spacer} />
      <button type="button" disabled={pending} onClick={toggle}>
        {status === 'open' ? 'close the project' : 'open it again'}
      </button>
      <button type="button" className="danger" disabled={pending} onClick={() => deleteRef.current?.showModal()}>
        delete
      </button>

      <dialog ref={deleteRef} className={styles.dialog}>
        <h2>Delete this project</h2>
        <p className={styles.note}>
          Deletes <strong>{name}</strong> and its stored bill. This cannot be undone. Nothing changes in game.
        </p>
        <div className={styles.dialogActions}>
          <button type="button" className="quiet" disabled={pending} onClick={() => deleteRef.current?.close()}>
            keep it
          </button>
          <button type="button" className="danger" disabled={pending} onClick={remove}>
            delete the project
          </button>
        </div>
      </dialog>
    </div>
  )
}
