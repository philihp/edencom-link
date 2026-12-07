// The thank-you EVE mail of an industry project (docs/industry-project/
// design.md section 6, "Thank-you mail"): a pilot who delivered to a project
// gets one mail with thanks and the link to the project. The table
// industry_project_thanks records who got it, so nobody gets it twice and a
// later run finds everyone who has none.
//
// This file holds the rules: who is owed a mail, which character sends it,
// and what it says. Pure: no I/O. sendThanks.ts does the reads and queues the
// mail.
import { ascend, filter, find, map, sortWith } from 'ramda'

import type { Contributor } from './contributors.ts'

// mail_send_log.source of a thank-you mail.
export const THANKS_SOURCE = 'project'

// At most this many thank-you mails are queued for one corporation in one
// run. EVE refuses a character that sends many mails in a short time, and a
// refused mail is not sent again; the pilots that wait get theirs after the
// next pull.
export const MAX_THANKS_PER_RUN = 5

// One row of industry_project_thanks. `queued` says its mail is in
// mail_send_log.
export type ThanksRow = { characterId: number; requestId: string; queued: boolean }

// A pilot who is owed the mail. `requestId` is the id of a row that an
// earlier run wrote and did not queue (the run stopped between the two): the
// mail goes out under that id, so it cannot go out twice. Null: no row yet.
export type Owed = { contributor: Contributor; requestId: string | null }

// Everyone who delivered and has no queued mail, the largest contribution
// first (the order of contributorRows). Not a pilot who only signed up, and
// not a character of the project's owner: `yours` on a contributor says so.
export const owedThanks = (contributors: readonly Contributor[], rows: readonly ThanksRow[]): Owed[] => {
  const byCharacter = new Map(map((r): [number, ThanksRow] => [r.characterId, r], rows))
  const owed = (c: Contributor): boolean =>
    !c.signedUpOnly && !c.yours && byCharacter.get(c.characterId)?.queued !== true
  return map(
    (contributor: Contributor): Owed => ({
      contributor,
      requestId: byCharacter.get(contributor.characterId)?.requestId ?? null,
    }),
    filter(owed, [...contributors])
  )
}

// A character of the project's owner that could send the mail.
export type SenderCandidate = {
  registrationId: string
  name: string
  corporationId: number | null
  // Its token holds the grant to send EVE mail.
  canSend: boolean
}

const bySenderName = sortWith<SenderCandidate>([ascend((c) => c.name.toLowerCase()), ascend((c) => c.registrationId)])

// The mail comes from the corporation of the project (the owner's rule,
// 2026-12-07). EVE sends mail only as a character, so the sender is a
// character of the owner that is in that corporation and holds the send
// grant: the first by name. Null: nobody can send, and no mail is queued.
export const pickSender = (
  candidates: readonly SenderCandidate[],
  corporationId: number | null
): SenderCandidate | null =>
  corporationId == null
    ? null
    : (find((c) => c.corporationId === corporationId && c.canSend, bySenderName([...candidates])) ?? null)

// ── The text ────────────────────────────────────────────────────────────────

export type ThanksText = {
  pilot: string
  projectName: string
  productName: string
  // The corporation of the project: the mail is signed with its name.
  corporationName: string
  // What the pilot delivered so far, by component.
  lines: ReadonlyArray<{ units: number; name: string }>
  // The page of the project.
  url: string
}

export const thanksSubject = (projectName: string): string => `Thank you for your delivery to ${projectName}`

const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const escapeAttribute = (text: string): string => escapeText(text).replace(/"/g, '&quot;')

// A name can end with a full stop ("Holdings Inc."): no second one then.
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`)

const count = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 0 })

// The body in EVE mail markup: <br> for a line break, and the link as an
// anchor, since the EVE client does not make a link from a bare address.
export const thanksBody = (t: ThanksText): string =>
  [
    `Hello ${escapeText(t.pilot)},`,
    '',
    sentence(
      `Thank you for your delivery to ${escapeText(t.projectName)}, the ${escapeText(t.productName)} build of ${escapeText(t.corporationName)}`
    ),
    '',
    'Your deliveries so far:',
    ...map((l) => `${count(l.units)} x ${escapeText(l.name)}`, t.lines),
    '',
    'This page shows the progress of the build and your part of it:',
    `<a href="${escapeAttribute(t.url)}">${escapeText(t.url)}</a>`,
    '',
    escapeText(t.corporationName),
  ].join('<br>')

// ── What the owner sees beside a contributor ────────────────────────────────

export type ThanksMark = 'sent' | 'waiting' | 'failed'

// `status` is the status of the mail in mail_send_log, or null when the mail
// is not there yet. A mail that is queued or on its way waits.
export const thanksMark = (status: string | null): ThanksMark =>
  status === 'ok' ? 'sent' : status === 'error' ? 'failed' : 'waiting'

export const thanksMarkText = (mark: ThanksMark): string =>
  mark === 'sent' ? 'thanked' : mark === 'failed' ? 'mail failed' : 'mail waits'
