// The weekly goon-voice workflow's mail digest (src/goonVoice/mailDigest.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { digest, MAX_MAILS, pickMails, windowStart, type MailRow } from '../src/goonVoice/mailDigest.ts'

const mail = (mail_id: number, sent_at: string, body = 'hi'): MailRow => ({
  mail_id,
  from_id: 90000001,
  subject: `s${mail_id}`,
  sent_at,
  body,
})

test('the window starts when the members text last changed, else a week back', () => {
  const now = new Date('2026-12-21T03:39:00Z')
  assert.equal(windowStart('2026-12-15T01:00:00Z', now), '2026-12-15T01:00:00Z')
  assert.equal(windowStart(null, now), '2026-12-14T03:39:00.000Z')
})

test('copies of one mail on several alts fold into one, newest first', () => {
  const rows = [mail(1, '2026-12-16T00:00:00Z'), mail(2, '2026-12-17T00:00:00Z'), mail(1, '2026-12-16T00:00:00Z')]
  assert.deepEqual(
    pickMails(rows).map((m) => m.mail_id),
    [2, 1]
  )
})

test('at most MAX_MAILS', () => {
  const rows = Array.from({ length: MAX_MAILS + 5 }, (_, i) =>
    mail(i, `2026-12-16T00:00:${String(i % 60).padStart(2, '0')}Z`)
  )
  assert.equal(pickMails(rows).length, MAX_MAILS)
})

test('the digest names the sender and strips EVE markup', () => {
  const text = digest([mail(7, '2026-12-16T00:00:00Z', 'o7<br>fly <b>safe</b>')], new Map([[90000001, 'Some Goon']]))
  assert.match(text, /^## 1\. s7\nFrom: Some Goon · 2026-12-16\n\no7\nfly safe$/)
})

test('an unknown sender shows as an id', () => {
  assert.match(digest([mail(7, '2026-12-16T00:00:00Z')], new Map()), /From: #90000001/)
})
