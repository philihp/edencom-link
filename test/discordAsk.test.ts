// The question an interaction asks (src/app/api/discord/askQuestion.ts):
// only in the Edencom server, from /ask or the "Ask Edencom" message menu,
// and the mail and Discord text made from it.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  isAskCommand,
  MAX_QUESTION_LENGTH,
  questionMailBody,
  questionOf,
  questionSubject,
  quotedQuestion,
} from '../src/app/api/discord/askQuestion.ts'
import { DISCORD_MAIL_GUILD_ID } from '../src/app/mail/discordAddress.ts'

const slash = (question: string, over = {}) => ({
  id: 'i1',
  guild_id: DISCORD_MAIL_GUILD_ID,
  channel_id: 'c1',
  data: { name: 'ask', type: 1, options: [{ name: 'question', value: question }] },
  member: { nick: null, user: { id: 'u1', username: 'bee', global_name: 'Bee' } },
  ...over,
})

test('isAskCommand knows both ways of asking', () => {
  assert.equal(isAskCommand('ask'), true)
  assert.equal(isAskCommand('Ask Edencom'), true)
  assert.equal(isAskCommand('edencom'), false)
})

test('/ask in the Edencom server is a question', () => {
  assert.deepEqual(questionOf(slash('  where is the Keepstar?  ')), {
    ok: true,
    question: { question: 'where is the Keepstar?', askerId: 'u1', askerName: 'Bee', messageId: null, aboutName: null },
  })
})

test('another server, an empty question and a long one are refused', () => {
  assert.equal(questionOf(slash('hi', { guild_id: '1' })).ok, false)
  assert.equal(questionOf(slash('   ')).ok, false)
  assert.equal(questionOf(slash('x'.repeat(MAX_QUESTION_LENGTH + 1))).ok, false)
})

test('the message menu asks the text of that message, and the answer replies to it', () => {
  const verdict = questionOf({
    guild_id: DISCORD_MAIL_GUILD_ID,
    channel_id: 'c1',
    data: {
      name: 'Ask Edencom',
      type: 3,
      target_id: 'm9',
      resolved: { messages: { m9: { id: 'm9', content: 'is fuel low?', author: { id: 'u2', username: 'wasp' } } } },
    },
    member: { nick: 'Queen', user: { id: 'u1', username: 'bee' } },
  })
  assert.deepEqual(verdict, {
    ok: true,
    question: { question: 'is fuel low?', askerId: 'u1', askerName: 'Queen', messageId: 'm9', aboutName: 'wasp' },
  })
})

test('subject, mail body and quote', () => {
  assert.equal(questionSubject('short\nmore'), 'Discord: short')
  assert.equal(questionSubject('x'.repeat(200)).length, 'Discord: '.length + 80)
  const q = { question: 'a < b\nok', askerId: 'u1', askerName: 'Bee', messageId: null, aboutName: null }
  assert.equal(questionMailBody(q, 'general'), 'Bee asked in #general:<br><br>a &lt; b<br>ok')
  assert.equal(quotedQuestion(q), '**Bee asked Edencom:**\n> a < b\n> ok')
})
