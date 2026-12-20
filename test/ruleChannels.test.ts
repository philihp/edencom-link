import assert from 'node:assert/strict'
import test from 'node:test'

import { ruleTargets } from '../src/jobs/ruleChannels.js'

const channels = [
  { id: 'a1', user_id: 'A' },
  { id: 'a2', user_id: 'A' },
  { id: 'b1', user_id: 'B' },
]

test('a rule with no channel goes to every live channel of its account', () => {
  assert.deepEqual(ruleTargets([{ id: 'r1', user_id: 'A', discord_channel_id: null }], channels), [
    { id: 'a1', user_id: 'A', rule_id: 'r1' },
    { id: 'a2', user_id: 'A', rule_id: 'r1' },
  ])
})

test('a rule on one channel goes only there', () => {
  assert.deepEqual(ruleTargets([{ id: 'r1', user_id: 'A', discord_channel_id: 'a2' }], channels), [
    { id: 'a2', user_id: 'A', rule_id: 'r1' },
  ])
})

test('a rule on a channel that is not live goes nowhere', () => {
  assert.deepEqual(ruleTargets([{ id: 'r1', user_id: 'A', discord_channel_id: 'gone' }], channels), [])
})

test('a rule never reaches another account', () => {
  assert.deepEqual(ruleTargets([{ id: 'r1', user_id: 'A', discord_channel_id: 'b1' }], channels), [])
})

test('two rules on one channel give one target', () => {
  assert.deepEqual(
    ruleTargets(
      [
        { id: 'r1', user_id: 'A', discord_channel_id: null },
        { id: 'r2', user_id: 'A', discord_channel_id: 'a1' },
        { id: 'r3', user_id: 'B', discord_channel_id: null },
      ],
      channels
    ),
    [
      { id: 'a1', user_id: 'A', rule_id: 'r1' },
      { id: 'a2', user_id: 'A', rule_id: 'r1' },
      { id: 'b1', user_id: 'B', rule_id: 'r3' },
    ]
  )
})
