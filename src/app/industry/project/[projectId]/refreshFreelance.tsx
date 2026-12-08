'use client'
// The refresh button of the freelance jobs panel: reads the jobs of the
// project's corporation now, in place of a wait for the scheduled run
// (every 5 minutes).
import { useState, useTransition } from 'react'

import { refreshFreelanceJobs } from '../actions'
import styles from '../project.module.css'

type RefreshFreelanceProps = {
  projectId: string
  // A closed project is not pulled; the button says why.
  open: boolean
}

export const RefreshFreelance = ({ projectId, open }: RefreshFreelanceProps) => {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const refresh = () =>
    startTransition(async () => {
      setMessage(null)
      const result = await refreshFreelanceJobs(projectId)
      if (result.error) setMessage({ ok: false, text: result.error })
      else if (result.ok) setMessage({ ok: true, text: result.ok })
    })

  return (
    <span className={styles.refresh}>
      {message ? (
        <span role="status" className={message.ok ? styles.note : styles.error}>
          {message.text}
        </span>
      ) : null}
      <button
        type="button"
        disabled={pending || !open}
        title={open ? undefined : 'A closed project is not read. Open it again first.'}
        onClick={refresh}
      >
        {pending ? 'starting…' : 'refresh'}
      </button>
    </span>
  )
}
