'use client'
// The owner's switch for the thank-you EVE mail of a project (design section
// 6, "Thank-you mail"), with what it does in one line: who sends the mail, or
// why no mail can go out.
import Link from 'next/link'
import { useOptimistic, useState, useTransition } from 'react'

import { setThankContributors, type ActionResult } from '../actions'
import styles from '../project.module.css'
import { Switch } from '../../../switch'

type ThanksControlProps = {
  projectId: string
  on: boolean
  // The character that sends the mail, or null when none can.
  senderName: string | null
  // The corporation of the project, or null for a project with none.
  corporationName: string | null
  // A visitor who is not signed in can open the project, so the link in the
  // mail opens for every pilot.
  isPublic: boolean
}

export const ThanksControl = ({ projectId, on, senderName, corporationName, isPublic }: ThanksControlProps) => {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()
  // The switch slides at the press; when the change is refused, it goes back
  // at the end of the transition.
  const [shown, setShown] = useOptimistic(on)

  const toggle = () =>
    startTransition(async () => {
      setShown(!on)
      setMessage(null)
      const result: ActionResult = await setThankContributors(projectId, !on)
      if (result.error) setMessage({ ok: false, text: result.error })
      else if (result.ok) setMessage({ ok: true, text: result.ok })
    })

  return (
    <div className={styles.controls}>
      <Switch on={shown} label="Thank-you mail" pending={pending} onToggle={toggle} />
      <span>
        <strong>thank-you mail</strong>{' '}
        <span className={shown ? styles.switchOn : styles.switchOff}>{shown ? 'on' : 'off'}</span>
      </span>
      <span className={styles.note}>
        {!on ? (
          'No pilot gets a mail. When you turn it on, each pilot gets one mail with the deliveries that no mail covered yet.'
        ) : corporationName == null ? (
          'This project has no corporation, so no mail goes out.'
        ) : senderName == null ? (
          <>
            No mail goes out: none of your characters in {corporationName} has the grant to send EVE mail. Turn on
            &quot;Send in-game mail&quot; on the ESI Access page, then sign the character in again.{' '}
            <Link href="/settings/grants?from=characters">Open ESI Access &raquo;</Link>
          </>
        ) : (
          `${senderName} sends an EVE mail to each pilot after new deliveries, at most one an hour: what is new, the pilot's total in items and reward ISK, and the link to this page. Only to the pilot, never to a corporation.`
        )}
        {on && senderName != null && !isPublic
          ? ' The project is not public, so a pilot outside its audience cannot open the link.'
          : ''}
      </span>
      {message ? (
        <span role="status" className={message.ok ? styles.note : styles.error}>
          {message.text}
        </span>
      ) : null}
    </div>
  )
}
