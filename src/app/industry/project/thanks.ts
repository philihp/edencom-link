// The thank-you EVE mail of an industry project (docs/industry-project/
// design.md section 6, "Thank-you mail"): a pilot who delivers to a project
// gets a mail with thanks and the link to the project. The mail is a DIGEST
// (the owner's rule, 2026-12-07): what the pilot delivered since the last
// mail, and everything the pilot delivered to the project, each in items and
// in the ISK that the freelance jobs paid for them. The table
// industry_project_thanks has one row for each mail, with what the pilot had
// delivered at that mail, so a later run finds what is new and nothing is
// thanked twice.
//
// This file holds the rules: who is owed a mail, which character sends it,
// and what it says. Pure: no I/O. sendThanks.ts does the reads and queues the
// mail.
import { any, ascend, chain, filter, find, groupBy, init, last, map, sortWith, sum } from 'ramda'

import type { Contributor, ContributorLine } from './contributors.ts'

// mail_send_log.source of a thank-you mail.
export const THANKS_SOURCE = 'project'

// At most this many thank-you mails are queued for one corporation in one
// run. EVE refuses a character that sends many mails in a short time, and a
// refused mail is not sent again; the pilots that wait get theirs after the
// next pull.
export const MAX_THANKS_PER_RUN = 5

// What a pilot had delivered of one component, from the first delivery on:
// the units, and the ISK that the freelance jobs paid for them.
export type ThanksLine = { typeId: number; units: number; reward: number }

// One row of industry_project_thanks: one mail. `lines` is what the pilot had
// delivered to the project at that mail; `units` is their sum. `queued` says
// the mail is in mail_send_log.
export type ThanksRow = {
  characterId: number
  // 1 for the first mail of the pilot for the project, then 2, and so on.
  mailNumber: number
  requestId: string
  queued: boolean
  // EVE refused the mail (for example a pilot who charges for mail from
  // strangers). It is not sent again, and the pilot never got it.
  failed: boolean
  units: number
  lines: readonly ThanksLine[]
}

// A pilot who is owed a mail.
export type Owed = {
  contributor: Contributor
  mailNumber: number
  // The id of a row that an earlier run wrote and did not queue (the run
  // stopped between the two): the mail goes out under that id, so it cannot
  // go out twice. Null: no row yet.
  requestId: string | null
  // What the pilot had delivered at this mail: what the row holds.
  covered: readonly ThanksLine[]
  // What the pilot had delivered at the last mail that EVE did not refuse.
  // Null: there is none, or it did not record its components, so this mail
  // lists everything as "so far".
  before: readonly ThanksLine[] | null
}

const byMailNumber = sortWith<ThanksRow>([ascend((r) => r.mailNumber)])

const unitsOfType = (lines: readonly ThanksLine[], typeId: number): number =>
  find((l) => l.typeId === typeId, [...lines])?.units ?? 0

// Something is delivered that the last mail did not cover. A row that did
// not record its components (a mail of the first form) is compared by its
// total.
const hasNew = (now: readonly ContributorLine[], row: ThanksRow): boolean =>
  row.lines.length === 0
    ? sum(map((l) => l.units, now)) > row.units
    : any((l) => l.units > unitsOfType(row.lines, l.typeId), [...now])

const recorded = (row: ThanksRow | undefined): readonly ThanksLine[] | null =>
  row == null || row.lines.length === 0 ? null : row.lines

// The last mail that reached the pilot, or is on its way.
const lastSent = (rows: readonly ThanksRow[]): ThanksRow | undefined =>
  last(filter((r: ThanksRow) => r.queued && !r.failed, [...rows]))

// A refused mail is not sent again by itself: the pilot gets the next mail
// when they deliver more, and that mail counts from the last one they got.
const owedOf = (contributor: Contributor, rows: readonly ThanksRow[]): Owed[] => {
  const ordered = byMailNumber([...rows])
  const latest = last(ordered)
  const now: readonly ThanksLine[] = contributor.lines
  if (latest == null) return [{ contributor, mailNumber: 1, requestId: null, covered: now, before: null }]
  // A row with no mail: finish it, with what it holds.
  if (!latest.queued)
    return [
      {
        contributor,
        mailNumber: latest.mailNumber,
        requestId: latest.requestId,
        covered: recorded(latest) ?? now,
        before: recorded(lastSent(init(ordered))),
      },
    ]
  return hasNew(now, latest)
    ? [
        {
          contributor,
          mailNumber: latest.mailNumber + 1,
          requestId: null,
          covered: now,
          before: recorded(lastSent(ordered)),
        },
      ]
    : []
}

// Everyone who delivered something that no queued mail covers, the largest
// contribution first (the order of contributorRows). Not a pilot who only
// signed up, and not a character of the project's owner: `yours` on a
// contributor says so.
export const owedThanks = (contributors: readonly Contributor[], rows: readonly ThanksRow[]): Owed[] => {
  const byCharacter = groupBy((r: ThanksRow) => String(r.characterId), [...rows])
  return chain(
    (c: Contributor) => owedOf(c, byCharacter[String(c.characterId)] ?? []),
    filter((c: Contributor) => !c.signedUpOnly && !c.yours, [...contributors])
  )
}

// What is new between two mails: for each component, the units and the ISK
// that the mail before did not have. A reward that became smaller counts as
// nothing new.
export const newSince = (covered: readonly ThanksLine[], before: readonly ThanksLine[]): ThanksLine[] =>
  filter(
    (l: ThanksLine) => l.units > 0,
    map(
      (l: ThanksLine): ThanksLine => {
        const was = find((b) => b.typeId === l.typeId, [...before])
        return {
          typeId: l.typeId,
          units: l.units - (was?.units ?? 0),
          reward: Math.max(0, l.reward - (was?.reward ?? 0)),
        }
      },
      [...covered]
    )
  )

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

export type TextLine = { units: number; name: string; reward: number }

export type ThanksText = {
  pilot: string
  projectName: string
  productName: string
  // The corporation of the project: the mail is signed with its name.
  corporationName: string
  // What the pilot delivered since the last mail, by component. Null on the
  // first mail, which lists everything as "so far".
  fresh: readonly TextLine[] | null
  // Everything the pilot delivered to the project, by component.
  total: readonly TextLine[]
  // The page of the project.
  url: string
}

export const thanksSubject = (projectName: string): string => `Thank you for your delivery to ${projectName}`

const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const escapeAttribute = (text: string): string => escapeText(text).replace(/"/g, '&quot;')

// A name can end with a full stop ("Holdings Inc."): no second one then.
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`)

const count = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 0 })

// A section: its name in bold, then one fact on each line.
const section = (title: string, facts: readonly string[]): string[] => [
  `<b>${escapeText(title)}</b>`,
  ...map((fact) => `- ${fact}`, facts),
]

// A reward that is not known (0) is not shown.
const lineFact = (l: TextLine): string =>
  `${count(l.units)} x ${escapeText(l.name)}${l.reward > 0 ? `: ${count(l.reward)} ISK` : ''}`

// The deliveries of one scope: each component, then the sums.
const deliveryFacts = (lines: readonly TextLine[]): string[] => {
  const reward = sum(map((l) => l.reward, lines))
  return [
    ...map(lineFact, lines),
    `Items: ${count(sum(map((l) => l.units, lines)))}`,
    ...(reward > 0 ? [`Reward: ${count(reward)} ISK`] : []),
  ]
}

// The body in EVE mail markup: <br> for a line break, <b> for a section name,
// and the link as an anchor, since the EVE client does not make a link from a
// bare address. After the thanks, the mail is a list of facts in sections,
// one section for each scope (the owner's rule, 2026-12-07): what is new
// since the last mail (not in the first mail), all the pilot's deliveries to
// the project, and the build.
export const thanksBody = (t: ThanksText): string =>
  [
    `Hello ${escapeText(t.pilot)},`,
    '',
    sentence(`Thank you for your delivery to ${escapeText(t.projectName)}`),
    '',
    ...(t.fresh == null ? [] : [...section('Since our last mail to you', deliveryFacts(t.fresh)), '']),
    ...section(`All your deliveries to ${t.projectName}`, deliveryFacts(t.total)),
    '',
    ...section('The build', [
      `Product: ${escapeText(t.productName)}`,
      `Corporation: ${escapeText(t.corporationName)}`,
      `Progress and your part of it: <a href="${escapeAttribute(t.url)}">${escapeText(t.url)}</a>`,
    ]),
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
