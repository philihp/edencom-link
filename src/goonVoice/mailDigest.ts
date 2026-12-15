// The mail the weekly goon-voice workflow hands to Claude
// (.github/workflows/goon-voice.yml, src/goonVoiceMail.ts): the mail the
// owner's characters received since the members' text last changed, as one
// Markdown file in the runner's temp folder. Never printed, never committed.
// Pure: the script does the reads.
import { addIndex, ascend, descend, join, map, prop, sortWith, take, uniqBy } from 'ramda'

import { mailText } from '../mailText.ts'

export type MailRow = {
  mail_id: number
  from_id: number
  subject: string | null
  sent_at: string
  body: string | null
}

export const MAX_MAILS = 200
export const DEFAULT_WINDOW_DAYS = 7

// The start of the mail window: when the members' text last changed, else a week back.
export const windowStart = (updatedAt: string | null, now: Date): string =>
  updatedAt ?? new Date(now.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000).toISOString()

// One mail per id (copies on several alts fold), newest first, capped.
export const pickMails = (rows: readonly MailRow[]): MailRow[] =>
  take(MAX_MAILS, sortWith<MailRow>([descend(prop('sent_at')), ascend(prop('mail_id'))], uniqBy(prop('mail_id'), rows)))

const entry = (names: ReadonlyMap<number, string>) => (mail: MailRow, i: number) =>
  [
    `## ${i + 1}. ${mail.subject?.trim() || '(no subject)'}`,
    `From: ${names.get(mail.from_id) ?? `#${mail.from_id}`} · ${mail.sent_at.slice(0, 10)}`,
    '',
    mailText(mail.body) ?? '(no body)',
  ].join('\n')

export const digest = (mails: readonly MailRow[], names: ReadonlyMap<number, string>): string =>
  join('\n\n', addIndex<MailRow, string>(map)(entry(names), mails))
