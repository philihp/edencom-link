// The thank-you EVE mail of an industry project: who is owed a mail, which
// character sends it, and what it says (src/app/industry/project/thanks.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import { contributorRows, type Participant } from '../src/app/industry/project/contributors.ts'
import {
  MAX_THANKS_PER_RUN,
  owedThanks,
  pickSender,
  thanksBody,
  thanksMark,
  thanksMarkText,
  thanksSubject,
  type SenderCandidate,
} from '../src/app/industry/project/thanks.ts'

const MARINES = 3810
const FACTORY = 21955

const jobs = {
  marines: { typeId: MARINES, multiplier: 1 },
  factory: { typeId: FACTORY, multiplier: 1 },
}

const participant = (jobId: string, characterId: number, name: string, contributed: number): Participant => ({
  jobId,
  characterId,
  name,
  state: 'Active',
  contributed,
})

const KINA = 2110000001
const OWNER = 2119020583
const IDLE = 2110000003
const BUSY = 2110000004

const contributors = contributorRows(
  [
    participant('marines', KINA, 'Kina Asaya', 22),
    participant('marines', OWNER, 'William Ralston', 50),
    participant('factory', IDLE, 'Idle Pilot', 0),
    participant('factory', BUSY, 'Busy Pilot', 4),
    participant('marines', BUSY, 'Busy Pilot', 10),
  ],
  jobs,
  { [FACTORY]: 50_000_000, [MARINES]: 4000 },
  new Set([OWNER])
)

const ids = (owed: ReturnType<typeof owedThanks>): number[] => owed.map((o) => o.contributor.characterId)

test('everyone who delivered and has no mail is owed one, the largest contribution first', () => {
  const owed = owedThanks(contributors, [])
  assert.deepEqual(ids(owed), [BUSY, KINA])
  assert.deepEqual(
    owed.map((o) => o.requestId),
    [null, null]
  )
})

test('a pilot who only signed up is not thanked', () => {
  assert.equal(ids(owedThanks(contributors, [])).includes(IDLE), false)
})

test('a character of the owner is not thanked', () => {
  assert.equal(ids(owedThanks(contributors, [])).includes(OWNER), false)
})

test('a pilot whose mail is queued is not owed a second one', () => {
  const owed = owedThanks(contributors, [{ characterId: KINA, requestId: 'r-kina', queued: true }])
  assert.deepEqual(ids(owed), [BUSY])
})

test('a row that was written and not queued is finished under its own request id', () => {
  const owed = owedThanks(contributors, [{ characterId: KINA, requestId: 'r-kina', queued: false }])
  assert.deepEqual(
    owed.map((o) => [o.contributor.characterId, o.requestId]),
    [
      [BUSY, null],
      [KINA, 'r-kina'],
    ]
  )
})

test('one run queues a small number of mails', () => {
  assert.ok(MAX_THANKS_PER_RUN >= 1 && MAX_THANKS_PER_RUN <= 10)
})

const CORP = 98734362

const candidate = (
  name: string,
  corporationId: number | null,
  canSend: boolean,
  registrationId = name
): SenderCandidate => ({ registrationId, name, corporationId, canSend })

test('the sender is a character of the owner in the corporation with the send grant', () => {
  const sender = pickSender(
    [candidate('Main', 1000, true), candidate('William Ralston', CORP, true), candidate('No Grant', CORP, false)],
    CORP
  )
  assert.equal(sender?.name, 'William Ralston')
})

test('with several, the first by name sends', () => {
  const sender = pickSender([candidate('zed', CORP, true), candidate('Alpha', CORP, true)], CORP)
  assert.equal(sender?.name, 'Alpha')
})

test('no character in the corporation can send: no sender', () => {
  assert.equal(pickSender([candidate('Main', 1000, true), candidate('No Grant', CORP, false)], CORP), null)
  assert.equal(pickSender([candidate('Main', 1000, true)], null), null)
})

test('the subject names the project', () => {
  assert.equal(thanksSubject('X1-Sotiyo'), 'Thank you for your delivery to X1-Sotiyo')
})

test('the body thanks the pilot, lists the deliveries, links the project and is signed by the corporation', () => {
  const body = thanksBody({
    pilot: 'Kina Asaya',
    projectName: 'X1-Sotiyo',
    productName: 'Sotiyo',
    corporationName: "Big Brother's Holdings Inc.",
    lines: [
      { units: 1022, name: 'Marines' },
      { units: 4, name: 'Structure Factory' },
    ],
    url: 'https://edencom.link/industry/project/abc',
  })
  assert.equal(
    body,
    [
      'Hello Kina Asaya,',
      '',
      "Thank you for your delivery to X1-Sotiyo, the Sotiyo build of Big Brother's Holdings Inc.",
      '',
      'Your deliveries so far:',
      '1,022 x Marines',
      '4 x Structure Factory',
      '',
      'This page shows the progress of the build and your part of it:',
      '<a href="https://edencom.link/industry/project/abc">https://edencom.link/industry/project/abc</a>',
      '',
      "Big Brother's Holdings Inc.",
    ].join('<br>')
  )
})

test('text that looks like markup arrives as text', () => {
  const body = thanksBody({
    pilot: '<b>Pilot</b>',
    projectName: 'Tom & Jerry <1>',
    productName: 'Sotiyo',
    corporationName: 'A & B',
    lines: [],
    url: 'https://edencom.link/industry/project/abc?x="1"&y=2',
  })
  assert.ok(body.includes('Hello &lt;b&gt;Pilot&lt;/b&gt;,'))
  assert.ok(body.includes('Tom &amp; Jerry &lt;1&gt;'))
  assert.ok(body.includes('href="https://edencom.link/industry/project/abc?x=&quot;1&quot;&amp;y=2"'))
  assert.ok(body.endsWith('<br>A &amp; B'))
})

test('the mark of a pilot follows the mail', () => {
  assert.equal(thanksMark('ok'), 'sent')
  assert.equal(thanksMark('error'), 'failed')
  assert.equal(thanksMark('queued'), 'waiting')
  assert.equal(thanksMark('pending'), 'waiting')
  assert.equal(thanksMark(null), 'waiting')
  assert.equal(thanksMarkText('sent'), 'thanked')
})
