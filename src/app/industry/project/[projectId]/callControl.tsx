'use client'
// The call button of a component and its dialog (design section 7): a
// signed-in pilot says how many units they will deliver, changes that, or
// takes it back. The button is in the row that opens the component's jobs,
// so its click does not open or fold the row, and the dialog is drawn at the
// end of the page (a portal), outside that row.
import { useEffect, useRef, useState, useTransition, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'

import { saveCall, withdrawCall } from '../callActions'
import { formatUnits } from '../format'
import styles from '../project.module.css'

export type CallJob = {
  name: string
  // Pilots signed up for the job in game, and the most the job takes (null:
  // no limit known).
  signedUp: number
  limit: number | null
}

type CallControlProps = {
  projectId: string
  typeId: number
  name: string
  // The viewer's call, or 0.
  quantity: number
  // The most the viewer can call now.
  max: number
  // Units of the viewer's call that a build stands behind.
  inBuild: number
  // A character of the viewer signed up for a job of this component.
  signedUp: boolean
  jobs: readonly CallJob[]
}

const jobLine = (j: CallJob): string =>
  j.limit == null
    ? `${formatUnits(j.signedUp)} signed up`
    : `${formatUnits(j.signedUp)} of ${formatUnits(j.limit)} signed up`

export const CallControl = ({ projectId, typeId, name, quantity, max, inBuild, signedUp, jobs }: CallControlProps) => {
  const dialog = useRef<HTMLDialogElement>(null)
  const [value, setValue] = useState(String(quantity > 0 ? quantity : Math.max(1, max)))
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // The dialog is made at the first press, then shown.
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (asked > 0 && !dialog.current?.open) dialog.current?.showModal()
  }, [asked])

  const open = (event: MouseEvent) => {
    // The button is inside the summary of the row.
    event.preventDefault()
    event.stopPropagation()
    setError(null)
    setAsked((n) => n + 1)
  }
  const run = (action: () => Promise<{ ok?: string; error?: string }>) =>
    startTransition(async () => {
      setError(null)
      const result = await action()
      if (result.error) setError(result.error)
      else dialog.current?.close()
    })

  const full = !signedUp && jobs.every((j) => j.limit != null && j.signedUp >= j.limit)

  return (
    <>
      <button type="button" className={`quiet ${styles.callButton}`} onClick={open}>
        {quantity > 0 ? `your call ${formatUnits(quantity)}` : 'call'}
      </button>
      {asked === 0
        ? null
        : createPortal(
            <dialog ref={dialog} className={styles.callDialog}>
              <form
                method="dialog"
                className={styles.callForm}
                onSubmit={(event) => {
                  event.preventDefault()
                  run(() => saveCall(projectId, typeId, value))
                }}
              >
                <h2 className={styles.callTitle}>{name}</h2>
                <div className={styles.callJobs}>
                  {jobs.map((j) => (
                    <div key={j.name} className={styles.callJob}>
                      <span className={styles.componentName}>{j.name}</span>
                      <span className={styles.num}>{jobLine(j)}</span>
                    </div>
                  ))}
                </div>
                {signedUp ? null : (
                  <div role="status" className={styles.callNotice}>
                    {full ? 'This job is full in game.' : 'Sign up for this job in game first.'}
                  </div>
                )}
                <label className={styles.callField}>
                  <span>units</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={Math.max(1, max)}
                    step={1}
                    value={value}
                    disabled={!signedUp || pending}
                    onChange={(event) => setValue(event.target.value)}
                  />
                  <span className={styles.num}>of {formatUnits(Math.max(0, max))}</span>
                </label>
                {inBuild > 0 ? (
                  <div className={styles.callJob}>
                    <span>in build</span>
                    <span className={styles.num}>{formatUnits(inBuild)}</span>
                  </div>
                ) : null}
                {error ? (
                  <div role="status" className={styles.error}>
                    {error}
                  </div>
                ) : null}
                <div className={styles.callButtons}>
                  <button type="submit" className="primary" disabled={!signedUp || pending || max <= 0}>
                    {pending ? '…' : quantity > 0 ? 'change' : 'call'}
                  </button>
                  {quantity > 0 ? (
                    <button type="button" disabled={pending} onClick={() => run(() => withdrawCall(projectId, typeId))}>
                      take back
                    </button>
                  ) : null}
                  <button type="button" className="quiet" disabled={pending} onClick={() => dialog.current?.close()}>
                    close
                  </button>
                </div>
              </form>
            </dialog>,
            document.body
          )}
    </>
  )
}
