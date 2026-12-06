'use client'
// The owner's buttons of the stock panel: allocate free units of a stack to
// this project, release or move stock that was allocated by hand, and read
// the corporation's assets again. Each one is one server action; the page
// reads again when it ends.
import { useState, useTransition } from 'react'

import { allocateStock, moveStock, refreshStock, releaseStock, type ActionResult } from '../actions'
import { formatUnits } from '../format'
import styles from '../project.module.css'

// One action at a time, with its error beside the button.
const useAction = () => {
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult>) =>
    startTransition(async () => {
      setError(null)
      const result = await action()
      if (result.error) setError(result.error)
    })
  return { error, pending, run }
}

const ErrorNote = ({ error }: { error: string | null }) =>
  error ? (
    <span role="status" className={styles.error}>
      {error}
    </span>
  ) : null

type AllocateProps = {
  projectId: string
  itemId: number
  // The free units of the stack: what an empty quantity takes.
  free: number
}

// A quantity, or every free unit of the stack when the field is empty.
export const AllocateButton = ({ projectId, itemId, free }: AllocateProps) => {
  const { error, pending, run } = useAction()
  return (
    <form className={styles.stockAction} action={(formData) => run(() => allocateStock(projectId, itemId, formData))}>
      <ErrorNote error={error} />
      <input
        name="quantity"
        inputMode="numeric"
        size={7}
        placeholder={`all ${formatUnits(free)}`}
        aria-label="Units to allocate. Empty takes every free unit."
        disabled={pending}
      />
      <button type="submit" className="quiet" disabled={pending} title="Hold these units for this project.">
        {pending ? '…' : 'allocate'}
      </button>
    </form>
  )
}

type HeldProps = {
  projectId: string
  stockId: string
  // The owner's other open projects that have the item on their bill.
  targets: ReadonlyArray<{ id: string; name: string }>
}

// Release the units, or move them to another project of the owner.
export const HeldStockActions = ({ projectId, stockId, targets }: HeldProps) => {
  const { error, pending, run } = useAction()
  return (
    <span className={styles.stockAction}>
      <ErrorNote error={error} />
      {targets.length > 0 ? (
        <select
          value=""
          disabled={pending}
          aria-label="Move these units to another project"
          onChange={(event) => {
            const to = event.target.value
            if (to !== '') run(() => moveStock(projectId, stockId, to))
          }}
        >
          <option value="">move to…</option>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        className="quiet"
        disabled={pending}
        title="Make these units free for any project again."
        onClick={() => run(() => releaseStock(projectId, stockId))}
      >
        {pending ? '…' : 'release'}
      </button>
    </span>
  )
}

type RefreshProps = {
  projectId: string
  // A project with no corporation has no corporation assets to read.
  hasCorporation: boolean
}

export const RefreshStock = ({ projectId, hasCorporation }: RefreshProps) => {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const refresh = () =>
    startTransition(async () => {
      setMessage(null)
      const result = await refreshStock(projectId)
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
        disabled={pending || !hasCorporation}
        title={hasCorporation ? undefined : 'This project has no corporation to read assets from.'}
        onClick={refresh}
      >
        {pending ? 'starting…' : 'refresh'}
      </button>
    </span>
  )
}
