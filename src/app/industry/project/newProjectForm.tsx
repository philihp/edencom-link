'use client'
// The new project form: blueprint, ME, the altcorp, a name. The bill shows
// beside the form as the choices change, before the save. It is the same pure
// arithmetic the save uses (bill.ts), on the same SDE rows, but the save
// computes it again on the server and stores that.
import { useMemo, useState, useTransition } from 'react'
import { filter, map } from 'ramda'

import industryStyles from '../industry.module.css'
import { TypeIcon } from '../../typeIcon'
import { makeProject } from './actions'
import {
  ASSUMPTION_LABEL,
  billNeeds,
  CHOICE_KINDS,
  formatReduction,
  KIND_LABELS,
  ME_MAX,
  meLimit,
  NAME_MAX,
  structureReduction,
} from './bill'
import type { Choice } from './choices'
import { formatUnits } from './format'
import type { Altcorp } from './load'
import styles from './project.module.css'

type NewProjectFormProps = {
  choices: Choice[]
  altcorps: Altcorp[]
}

const ME_LEVELS = Array.from({ length: ME_MAX + 1 }, (_, level) => level)

export const NewProjectForm = ({ choices, altcorps }: NewProjectFormProps) => {
  const [blueprintTypeId, setBlueprintTypeId] = useState(choices[0]?.blueprintTypeId ?? 0)
  const [me, setMe] = useState(ME_MAX)
  // Controlled, so a refused save does not empty the fields (a form action
  // resets the uncontrolled fields of its form when it ends).
  const [name, setName] = useState('')
  const [corporationId, setCorporationId] = useState(altcorps[0]?.corporationId ?? 0)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const choice = choices.find((c) => c.blueprintTypeId === blueprintTypeId) ?? choices[0]
  const limit = meLimit(choice?.researchable ?? false)
  const shownMe = Math.min(me, limit)

  const needs = useMemo(
    () =>
      choice
        ? billNeeds(
            map((m) => ({ typeId: m.typeId, quantity: m.quantity, buildable: m.buildable }), choice.materials),
            shownMe
          )
        : [],
    [choice, shownMe]
  )
  const names = useMemo(
    () => new Map(map((m): [number, string] => [m.typeId, m.name], choice?.materials ?? [])),
    [choice]
  )

  const save = (formData: FormData) =>
    startTransition(async () => {
      setError(null)
      // On success the action sends the browser to the new project.
      const result = await makeProject(formData)
      if (result?.error) setError(result.error)
    })

  if (!choice) {
    return <div className={styles.empty}>The blueprint list is not available now. Try again in a moment.</div>
  }

  return (
    <form action={save} className={styles.formColumns}>
      <div className={styles.formFields}>
        <label className={styles.field}>
          blueprint
          <select name="blueprint" value={blueprintTypeId} onChange={(e) => setBlueprintTypeId(Number(e.target.value))}>
            {CHOICE_KINDS.map((kind) => {
              const ofKind = filter((c) => c.kind === kind, choices)
              return ofKind.length === 0 ? null : (
                <optgroup key={kind} label={KIND_LABELS[kind]}>
                  {ofKind.map((c) => (
                    <option key={c.blueprintTypeId} value={c.blueprintTypeId}>
                      {c.name} Blueprint
                    </option>
                  ))}
                </optgroup>
              )
            })}
          </select>
        </label>

        <label className={styles.field}>
          material efficiency of the blueprint
          <select name="me" value={shownMe} disabled={limit === 0} onChange={(e) => setMe(Number(e.target.value))}>
            {ME_LEVELS.filter((level) => level <= limit).map((level) => (
              <option key={level} value={level}>
                {level}%
              </option>
            ))}
          </select>
          {/* A disabled control sends nothing, so the value goes in beside it. */}
          {limit === 0 ? <input type="hidden" name="me" value="0" /> : null}
          {limit === 0 ? (
            <span className={styles.fieldNote}>A {choice.name} copy cannot be researched. ME stays 0.</span>
          ) : null}
        </label>

        {altcorps.length > 1 ? (
          <label className={styles.field}>
            freelance jobs from
            <select name="corporation" value={corporationId} onChange={(e) => setCorporationId(Number(e.target.value))}>
              {altcorps.map((a) => (
                <option key={a.corporationId} value={a.corporationId}>
                  {a.name}
                </option>
              ))}
            </select>
            <span className={styles.fieldNote}>Your altcorps: corporations that one of your characters directs.</span>
          </label>
        ) : (
          <div className={styles.note}>
            {altcorps.length === 1 ? (
              <>
                Freelance jobs from <strong>{altcorps[0].name}</strong>, the corporation that one of your characters
                directs.
              </>
            ) : (
              <>
                None of your characters directs a corporation that we can read, so this project has no corporation for
                its freelance jobs yet. You can still make it and see the bill.
              </>
            )}
          </div>
        )}

        <label className={styles.field}>
          name
          <input
            name="name"
            type="text"
            maxLength={NAME_MAX}
            placeholder={choice.name}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div className={styles.note}>
          One run, built in {ASSUMPTION_LABEL}:{' '}
          <span className={industryStyles.mono}>{formatReduction(structureReduction())}</span> on the bill, before ME.
        </div>

        <div>
          <button type="submit" className="primary" disabled={pending}>
            {pending ? 'making the project…' : 'make the project'}
          </button>
        </div>
        {error ? (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        ) : null}
      </div>

      <div className={styles.formBill}>
        <div className={`${styles.row} ${styles.rowHead} ${styles.billRow}`}>
          <span>
            component · {formatUnits(needs.length)} {needs.length === 1 ? 'kind' : 'kinds'}
          </span>
          <span className={styles.num}>base</span>
          <span className={styles.num}>need</span>
        </div>
        {needs.map((n) => (
          <div key={n.typeId} className={`${styles.row} ${styles.billRow}`}>
            <span className={styles.component}>
              <TypeIcon id={n.typeId} size={24} />
              <span className={styles.componentName}>{names.get(n.typeId) ?? `#${n.typeId}`}</span>
              {n.buildable ? null : <span className={styles.tag}>bought, not built</span>}
            </span>
            <span className={`${styles.num} ${industryStyles.soft}`}>{formatUnits(n.baseQuantity)}</span>
            <span className={styles.num}>{formatUnits(n.quantity)}</span>
          </div>
        ))}
      </div>
    </form>
  )
}
