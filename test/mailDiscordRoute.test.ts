// The Discord route of the mail router (src/app/mail/discordRouter.ts): id 0
// leaves the EVE path, only a question asked to one of the caller's own
// characters can be answered, the rest of the recipients still reach the
// endpoint, and a long answer is cut into Discord-sized messages.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  answerMessages,
  type DiscordAnswer,
  type DiscordQuestion,
  discordChunks,
  discordRoute,
  type DiscordRouteDeps,
  pickQuestion,
  splitRecipients,
} from '../src/app/mail/discordRouter.ts'
import { composeMailRoutes, isRefusal, type OutgoingMail, type RouteOutcome } from '../src/app/mail/router.ts'

const q = (over: Partial<DiscordQuestion> = {}): DiscordQuestion => ({
  mailId: 1_000_000_000_001,
  registrationId: 'mine',
  channelId: 'c1',
  messageId: 'm1',
  subject: 'Discord: where is the Keepstar?',
  createdAt: '2026-12-29T10:00:00Z',
  answeredAt: null,
  ...over,
})

const DISCORD = { recipient_id: 0, recipient_type: 'character' as const }
const PILOT = { recipient_id: 90000001, recipient_type: 'character' as const }

const mailTo = (recipients: OutgoingMail['draft']['recipients'], over: Partial<OutgoingMail> = {}): OutgoingMail => ({
  registrationId: 'mine',
  draft: {
    requestId: '11111111-1111-1111-1111-111111111111',
    recipients,
    subject: 'Re: Discord: where is the Keepstar?',
    body: 'In C-J6MT.<br>Come by.',
  },
  source: 'mcp',
  replyTo: null,
  ...over,
})

const fakeDeps = (questions: DiscordQuestion[], post: DiscordAnswer[] = []): DiscordRouteDeps<null> => ({
  ownRegistrationIds: () => ['mine'],
  senderName: () => 'Sir Cuddles',
  findQuestions: async (_ctx, ids, replyTo) =>
    questions.filter((x) => ids.includes(x.registrationId) && (replyTo == null || x.mailId === replyTo)),
  postAnswer: async (_ctx, answer) => {
    post.push(answer)
    return { ok: true, messageIds: ['d1'] }
  },
})

const endpoint =
  (seen: OutgoingMail[]) =>
  async (_ctx: null, m: OutgoingMail): Promise<RouteOutcome> => {
    seen.push(m)
    return { ok: true, deliveries: [{ via: 'eve', ok: true, mode: 'queued', logId: 7, requestId: m.draft.requestId }] }
  }

test('splitRecipients takes id 0 off and keeps the rest in order', () => {
  assert.deepEqual(splitRecipients([PILOT, DISCORD]), { discord: true, rest: [PILOT] })
  assert.deepEqual(splitRecipients([PILOT]), { discord: false, rest: [PILOT] })
})

test('a mail with no id 0 passes through untouched', async () => {
  const seen: OutgoingMail[] = []
  const posted: DiscordAnswer[] = []
  const m = mailTo([PILOT])
  const outcome = await composeMailRoutes([discordRoute(fakeDeps([q()], posted))])(endpoint(seen))(null, m)
  assert.deepEqual(seen, [m])
  assert.equal(posted.length, 0)
  assert.equal(isRefusal(outcome), false)
})

test('a reply to Discord alone posts and never reaches the endpoint', async () => {
  const seen: OutgoingMail[] = []
  const posted: DiscordAnswer[] = []
  const outcome = await composeMailRoutes([discordRoute(fakeDeps([q()], posted))])(endpoint(seen))(
    null,
    mailTo([DISCORD], { replyTo: 1_000_000_000_001 })
  )
  assert.equal(seen.length, 0)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].text, 'In C-J6MT.\nCome by.')
  assert.deepEqual(posted[0].messages, ['**Sir Cuddles:** In C-J6MT.\nCome by.'])
  assert.deepEqual(outcome, {
    ok: true,
    deliveries: [{ via: 'discord', ok: true, questionMailId: 1_000_000_000_001, messageIds: ['d1'] }],
  })
})

test('the other recipients still go to the endpoint, without id 0', async () => {
  const seen: OutgoingMail[] = []
  const outcome = await composeMailRoutes([discordRoute(fakeDeps([q()]))])(endpoint(seen))(
    null,
    mailTo([DISCORD, PILOT])
  )
  assert.deepEqual(
    seen.map((m) => m.draft.recipients),
    [[PILOT]]
  )
  assert.ok(!isRefusal(outcome))
  if (!isRefusal(outcome))
    assert.deepEqual(
      outcome.deliveries.map((d) => d.via),
      ['eve', 'discord']
    )
})

test("a question asked to someone else's character cannot be answered", async () => {
  const posted: DiscordAnswer[] = []
  const outcome = await composeMailRoutes([discordRoute(fakeDeps([q({ registrationId: 'theirs' })], posted))])(
    endpoint([])
  )(null, mailTo([DISCORD], { replyTo: 1_000_000_000_001 }))
  assert.equal(posted.length, 0)
  assert.ok(isRefusal(outcome))
  if (isRefusal(outcome)) assert.equal(outcome.status, 404)
})

test('a refused EVE part posts nothing to Discord', async () => {
  const posted: DiscordAnswer[] = []
  const outcome = await composeMailRoutes([discordRoute(fakeDeps([q()], posted))])(async () => ({
    status: 403,
    error: 'no grant',
  }))(null, mailTo([DISCORD, PILOT]))
  assert.equal(posted.length, 0)
  assert.ok(isRefusal(outcome))
})

test('a failed post after the EVE part is reported beside it, not as a refusal', async () => {
  const deps: DiscordRouteDeps<null> = {
    ...fakeDeps([q()]),
    postAnswer: async () => ({ ok: false, status: 502, error: 'Discord said no' }),
  }
  const outcome = await composeMailRoutes([discordRoute(deps)])(endpoint([]))(null, mailTo([DISCORD, PILOT]))
  assert.ok(!isRefusal(outcome))
  if (!isRefusal(outcome))
    assert.deepEqual(outcome.deliveries[1], {
      via: 'discord',
      ok: false,
      questionMailId: 1_000_000_000_001,
      error: 'Discord said no',
    })
})

test('an empty answer is refused', async () => {
  const outcome = await composeMailRoutes([discordRoute(fakeDeps([q()]))])(endpoint([]))(null, {
    ...mailTo([DISCORD]),
    draft: { ...mailTo([DISCORD]).draft, body: '<br> ' },
  })
  assert.ok(isRefusal(outcome))
})

test('pickQuestion: reply_all_to names exactly one question', () => {
  const a = q({ mailId: 1 })
  const b = q({ mailId: 2, answeredAt: '2026-12-29T11:00:00Z' })
  assert.equal(pickQuestion([a, b], 2, 'anything'), b)
  assert.equal(pickQuestion([a, b], 3, 'anything'), null)
})

test('pickQuestion: without it, the newest open question with the same subject', () => {
  const old = q({ mailId: 1, createdAt: '2026-12-29T09:00:00Z' })
  const answered = q({ mailId: 2, createdAt: '2026-12-29T12:00:00Z', answeredAt: '2026-12-29T12:05:00Z' })
  const newer = q({ mailId: 3, createdAt: '2026-12-29T11:00:00Z' })
  const other = q({ mailId: 4, createdAt: '2026-12-29T13:00:00Z', subject: 'Discord: fuel?' })
  assert.equal(pickQuestion([old, answered, newer, other], null, 'RE: re: discord: Where is the Keepstar?'), newer)
  assert.equal(pickQuestion([old], null, 'Something else'), null)
})

test('discordChunks cuts at paragraph, then line, then space, within the limit', () => {
  assert.deepEqual(discordChunks('aaaa\n\nbbbb', 8), ['aaaa', 'bbbb'])
  assert.deepEqual(discordChunks('aaa bbb ccc', 8), ['aaa bbb', 'ccc'])
  assert.deepEqual(discordChunks('abcdefghij', 4), ['abcd', 'efgh', 'ij'])
  assert.deepEqual(discordChunks('   '), [])
  const long = answerMessages('X', 'word '.repeat(1000))
  assert.ok(long.length > 1)
  assert.ok(long.every((m) => m.length <= 2000))
  assert.ok(long[0].startsWith('**X:** '))
})
