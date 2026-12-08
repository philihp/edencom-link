// The thank-you EVE mail of an industry project: who is owed a mail, which
// character sends it, and what it says (src/app/industry/project/thanks.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import { contributorRows, type Participant } from '../src/app/industry/project/contributors.ts'
import {
  MAX_THANKS_PER_HOUR,
  thanksBudget,
  newSince,
  THANKS_INTERVAL_MS,
  owedThanks,
  pickSender,
  thanksBody,
  thanksMark,
  thanksMarkText,
  thanksSubject,
  type SenderCandidate,
  type ThanksLine,
  type ThanksRow,
} from '../src/app/industry/project/thanks.ts'

const MARINES = 3810
const FACTORY = 21955

// The reward is in ISK for one point of progress.
const jobs = {
  marines: { typeId: MARINES, multiplier: 1, reward: 69_420 },
  factory: { typeId: FACTORY, multiplier: 1, reward: 50_000_000 },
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

const marines = (units: number): ThanksLine => ({ typeId: MARINES, units, reward: units * 69_420 })

// The time of the run.
const NOW = Date.parse('2026-12-08T04:00:00Z')

// One mail of Kina, queued two hours before the run and not refused, unless
// the test says so.
const row = (mailNumber: number, lines: ThanksLine[], more: Partial<ThanksRow> = {}): ThanksRow => ({
  characterId: KINA,
  mailNumber,
  requestId: `r-kina-${mailNumber}`,
  queued: true,
  failed: false,
  units: lines.reduce((n, l) => n + l.units, 0),
  lines,
  at: NOW - 2 * THANKS_INTERVAL_MS,
  ...more,
})

const ids = (owed: ReturnType<typeof owedThanks>): number[] => owed.map((o) => o.contributor.characterId)

const ofKina = (rows: ThanksRow[]) =>
  owedThanks(contributors, rows, NOW).filter((o) => o.contributor.characterId === KINA)

test('the reward of a pilot is the reward of the jobs for what they delivered', () => {
  const kina = contributors.find((c) => c.characterId === KINA)
  assert.equal(kina?.reward, 1_527_240)
  assert.deepEqual(kina?.lines, [marines(22)])
  const busy = contributors.find((c) => c.characterId === BUSY)
  assert.equal(busy?.reward, 4 * 50_000_000 + 10 * 69_420)
})

test('everyone who delivered and has no mail is owed the first one, the largest contribution first', () => {
  const owed = owedThanks(contributors, [], NOW)
  assert.deepEqual(ids(owed), [BUSY, KINA])
  assert.deepEqual(
    owed.map((o) => [o.mailNumber, o.requestId, o.before]),
    [
      [1, null, null],
      [1, null, null],
    ]
  )
  assert.deepEqual(owed[1].covered, [marines(22)])
})

test('a pilot who only signed up is not thanked', () => {
  assert.equal(ids(owedThanks(contributors, [], NOW)).includes(IDLE), false)
})

test('a character of the owner is not thanked', () => {
  assert.equal(ids(owedThanks(contributors, [], NOW)).includes(OWNER), false)
})

test('a pilot with nothing new since the last mail is not owed one', () => {
  assert.deepEqual(ofKina([row(1, [marines(22)])]), [])
  assert.deepEqual(ofKina([row(1, [marines(10)]), row(2, [marines(22)])]), [])
})

test('a pilot who delivered more since the last mail is owed the next mail, counted from that mail', () => {
  const [owed] = ofKina([row(1, [marines(14)])])
  assert.equal(owed.mailNumber, 2)
  assert.equal(owed.requestId, null)
  assert.deepEqual(owed.covered, [marines(22)])
  assert.deepEqual(owed.before, [marines(14)])
  assert.deepEqual(newSince(owed.covered, owed.before ?? []), [marines(8)])
})

test('the next mail waits until the last one is an hour old', () => {
  const minutes = (n: number): number => NOW - n * 60 * 1000
  // More delivered 5 minutes after the last mail: not yet.
  assert.deepEqual(ofKina([row(1, [marines(14)], { at: minutes(5) })]), [])
  assert.deepEqual(ofKina([row(1, [marines(14)], { at: minutes(59) })]), [])
  // An hour after it: the next mail, with all that is new by then.
  const [owed] = ofKina([row(1, [marines(14)], { at: minutes(60) })])
  assert.equal(owed.mailNumber, 2)
  assert.deepEqual(newSince(owed.covered, owed.before ?? []), [marines(8)])
  // A refused mail holds the next one back the same way.
  assert.deepEqual(ofKina([row(1, [marines(14)], { failed: true, at: minutes(5) })]), [])
  // A row with no time does not hold a mail back.
  assert.equal(ofKina([row(1, [marines(14)], { at: null })]).length, 1)
})

test('a row that was written and not queued is finished without a wait', () => {
  const [owed] = ofKina([row(1, [marines(10)]), row(2, [marines(18)], { queued: false, at: NOW - 1000 })])
  assert.equal(owed.requestId, 'r-kina-2')
})

test('the first mail of a pilot does not wait', () => {
  assert.equal(ofKina([]).length, 1)
})

test('what is new is by component, and a component with nothing new is left out', () => {
  const factory = (units: number): ThanksLine => ({ typeId: FACTORY, units, reward: units * 50_000_000 })
  assert.deepEqual(newSince([factory(4), marines(10)], [marines(10)]), [factory(4)])
  assert.deepEqual(newSince([factory(4), marines(10)], [factory(1), marines(4)]), [factory(3), marines(6)])
})

test('a row that was written and not queued is finished under its own request id, with what it holds', () => {
  const [owed] = ofKina([row(1, [marines(10)]), row(2, [marines(18)], { queued: false })])
  assert.equal(owed.mailNumber, 2)
  assert.equal(owed.requestId, 'r-kina-2')
  // What the row holds, not what is delivered now (22): the next mail has the rest.
  assert.deepEqual(owed.covered, [marines(18)])
  assert.deepEqual(owed.before, [marines(10)])
})

test('a refused mail is not sent again, and the next mail counts from the last mail the pilot got', () => {
  // Nothing new since the refused mail: no mail.
  assert.deepEqual(ofKina([row(1, [marines(22)], { failed: true })]), [])
  // More delivered: the first mail never arrived, so this one lists everything.
  const [first] = ofKina([row(1, [marines(14)], { failed: true })])
  assert.equal(first.mailNumber, 2)
  assert.equal(first.before, null)
  // With a mail that did arrive before the refused one, it counts from that.
  const [next] = ofKina([row(1, [marines(5)]), row(2, [marines(14)], { failed: true })])
  assert.equal(next.mailNumber, 3)
  assert.deepEqual(next.before, [marines(5)])
})

test('a row of the first form of the mail has no components: it is compared by its total', () => {
  assert.deepEqual(ofKina([row(1, [], { units: 22 })]), [])
  const [owed] = ofKina([row(1, [], { units: 14 })])
  assert.equal(owed.mailNumber, 2)
  // What was in that mail is not known by component: this mail lists everything.
  assert.equal(owed.before, null)
})

test('a corporation queues a small number of mails in one hour', () => {
  assert.ok(MAX_THANKS_PER_HOUR >= 1 && MAX_THANKS_PER_HOUR <= 10)
  assert.equal(thanksBudget(0), MAX_THANKS_PER_HOUR)
  assert.equal(thanksBudget(2), MAX_THANKS_PER_HOUR - 2)
  assert.equal(thanksBudget(MAX_THANKS_PER_HOUR), 0)
  assert.equal(thanksBudget(MAX_THANKS_PER_HOUR + 3), 0)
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

const text = {
  pilot: 'Kina Asaya',
  projectName: 'X1-Sotiyo',
  productName: 'Sotiyo',
  corporationName: "Big Brother's Holdings Inc.",
  url: 'https://edencom.link/industry/project/abc',
}

const closing = [
  '',
  '<b>The build</b>',
  '- Product: Sotiyo',
  "- Corporation: Big Brother's Holdings Inc.",
  '- Progress and your part of it: <a href="https://edencom.link/industry/project/abc">https://edencom.link/industry/project/abc</a>',
  '',
  "Big Brother's Holdings Inc.",
]

const opening = ['Hello Kina Asaya,', '', 'Thank you for your delivery to X1-Sotiyo.', '']

test('the first mail has two sections of facts: all the deliveries, and the build', () => {
  const body = thanksBody({
    ...text,
    fresh: null,
    total: [
      { units: 1022, name: 'Marines', reward: 1022 * 69_420 },
      { units: 4, name: 'Structure Factory', reward: 200_000_000 },
    ],
  })
  assert.equal(
    body,
    [
      ...opening,
      '<b>All your deliveries to X1-Sotiyo</b>',
      '- 1,022 x Marines: 70,947,240 ISK',
      '- 4 x Structure Factory: 200,000,000 ISK',
      '- Items: 1,026',
      '- Reward: 270,947,240 ISK',
      ...closing,
    ].join('<br>')
  )
})

test('a later mail is a digest: a section for what is new since the last mail comes first', () => {
  const body = thanksBody({
    ...text,
    fresh: [
      { units: 8, name: 'Marines', reward: 555_360 },
      { units: 1, name: 'Structure Docking Bay', reward: 40_400_000 },
    ],
    total: [
      { units: 30, name: 'Marines', reward: 2_082_600 },
      { units: 1, name: 'Structure Docking Bay', reward: 40_400_000 },
    ],
  })
  assert.equal(
    body,
    [
      ...opening,
      '<b>Since our last mail to you</b>',
      '- 8 x Marines: 555,360 ISK',
      '- 1 x Structure Docking Bay: 40,400,000 ISK',
      '- Items: 9',
      '- Reward: 40,955,360 ISK',
      '',
      '<b>All your deliveries to X1-Sotiyo</b>',
      '- 30 x Marines: 2,082,600 ISK',
      '- 1 x Structure Docking Bay: 40,400,000 ISK',
      '- Items: 31',
      '- Reward: 42,482,600 ISK',
      ...closing,
    ].join('<br>')
  )
})

test('a reward that is not known is not shown', () => {
  const body = thanksBody({ ...text, fresh: null, total: [{ units: 1, name: 'Marines', reward: 0 }] })
  assert.ok(body.includes('<br>- 1 x Marines<br>- Items: 1<br><br><b>The build</b>'))
})

test('a project name that ends with a full stop gets no second one', () => {
  const body = thanksBody({ ...text, projectName: 'Keepstar Inc.', fresh: null, total: [] })
  assert.ok(body.includes('Thank you for your delivery to Keepstar Inc.<br>'))
})

test('text that looks like markup arrives as text', () => {
  const body = thanksBody({
    pilot: '<b>Pilot</b>',
    projectName: 'Tom & Jerry <1>',
    productName: 'Sotiyo',
    corporationName: 'A & B',
    fresh: null,
    total: [{ units: 2, name: 'A <b> & C', reward: 0 }],
    url: 'https://edencom.link/industry/project/abc?x="1"&y=2',
  })
  assert.ok(body.includes('Hello &lt;b&gt;Pilot&lt;/b&gt;,'))
  assert.ok(body.includes('Thank you for your delivery to Tom &amp; Jerry &lt;1&gt;.'))
  assert.ok(body.includes('<b>All your deliveries to Tom &amp; Jerry &lt;1&gt;</b>'))
  assert.ok(body.includes('- 2 x A &lt;b&gt; &amp; C'))
  assert.ok(body.includes('- Corporation: A &amp; B'))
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
