'use client'
// The owner's buttons on a freelance job: link it to this project, move it
// here from another project, or take it off. Each one is one server action;
// the page reads again when it ends.
import { useState, useTransition } from 'react'
import { match } from 'ts-pattern'

import { linkJob, unlinkJob } from '../actions'
import styles from '../project.module.css'

export type LinkVerb = 'link' | 'move' | 'unlink'

type LinkButtonProps = {
  projectId: string
  jobId: string
  verb: LinkVerb
}

const label = (verb: LinkVerb): string =>
  match(verb)
    .with('link', () => 'link')
    .with('move', () => 'move here')
    .with('unlink', () => 'take off')
    .exhaustive()

const title = (verb: LinkVerb): string =>
  match(verb)
    .with('link', () => 'Count the deliveries to this job for this project.')
    .with('move', () => 'Take this job off the other project and count it for this one.')
    .with('unlink', () => 'Stop counting this job for this project. It is not linked again by itself.')
    .exhaustive()

export const LinkButton = ({ projectId, jobId, verb }: LinkButtonProps) => {
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const run = () =>
    startTransition(async () => {
      setError(null)
      const result = await (verb === 'unlink' ? unlinkJob(projectId, jobId) : linkJob(projectId, jobId))
      if (result.error) setError(result.error)
    })

  return (
    <span className={styles.linkAction}>
      {error ? (
        <span role="status" className={styles.error}>
          {error}
        </span>
      ) : null}
      <button type="button" className="quiet" disabled={pending} title={title(verb)} onClick={run}>
        {pending ? '…' : label(verb)}
      </button>
    </span>
  )
}
