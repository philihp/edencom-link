// The mail router's composition (src/app/mail/router.ts): routes run first to
// last in front of the endpoint, each sees what the one before passed on, and
// a route that does not call next keeps the mail from the endpoint.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { composeMailRoutes, isRefusal, type MailMiddleware, type OutgoingMail } from '../src/app/mail/router.ts'

const mail: OutgoingMail = {
  registrationId: 'r1',
  draft: { requestId: 'id', recipients: [{ recipient_id: 5, recipient_type: 'character' }], subject: 's', body: 'b' },
  source: 'mcp',
  replyTo: null,
}

test('with no routes the endpoint gets the mail as it is', async () => {
  const seen: OutgoingMail[] = []
  const send = composeMailRoutes<null>([])(async (_ctx, m) => {
    seen.push(m)
    return { ok: true, deliveries: [] }
  })
  await send(null, mail)
  assert.deepEqual(seen, [mail])
})

test('routes run in order, outermost first, and can change the mail for the next', async () => {
  const order: string[] = []
  const tag =
    (name: string): MailMiddleware<null> =>
    (ctx, m, next) => {
      order.push(name)
      return next(ctx, { ...m, draft: { ...m.draft, subject: `${m.draft.subject}+${name}` } })
    }
  const send = composeMailRoutes([tag('a'), tag('b')])(async (_ctx, m) => {
    order.push(`end:${m.draft.subject}`)
    return { ok: true, deliveries: [] }
  })
  await send(null, mail)
  assert.deepEqual(order, ['a', 'b', 'end:s+a+b'])
})

test('a route that answers alone keeps the mail from the endpoint', async () => {
  let reached = false
  const stop: MailMiddleware<null> = async () => ({ status: 404, error: 'no' })
  const send = composeMailRoutes([stop])(async () => {
    reached = true
    return { ok: true, deliveries: [] }
  })
  const outcome = await send(null, mail)
  assert.equal(reached, false)
  assert.equal(isRefusal(outcome), true)
})
