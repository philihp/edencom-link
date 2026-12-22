import assert from 'node:assert/strict'
import test from 'node:test'

import { composeTradeAlert, formatIsk, planTradeAlerts, topPercent, tradeDigestSource } from '../src/jobs/tradeAlert.js'

test('formatIsk writes the compact figure', () => {
  assert.equal(formatIsk(4_123_456_789), '4.12 b')
  assert.equal(formatIsk('276000000.00'), '276.0 m')
  assert.equal(formatIsk(950_000), '950 k')
  assert.equal(formatIsk(12), '12')
  assert.equal(formatIsk(2.5e12), '2.50 t')
})

test('topPercent rounds up and never reads 0', () => {
  assert.equal(topPercent(2 / 43), 5)
  assert.equal(topPercent(0.0001), 1)
  assert.equal(topPercent(null), null)
})

test('composeTradeAlert names the trade, the place, the rank and the owner', () => {
  assert.deepEqual(
    composeTradeAlert({
      match: { is_buy: false, quantity: 3, value: 4_120_000_000, top_share: 0.02 },
      typeName: 'Revelation',
      typeId: 19720,
      placeName: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
      ownerName: 'Pilot Name',
    }),
    {
      subject: 'Large sell',
      body: 'Sold 3 × Revelation for 4.12 b ISK at Jita IV - Moon 4 - Caldari Navy Assembly Plant — top 2 % of your sells (90 days) · Pilot Name',
    }
  )
  assert.equal(
    composeTradeAlert({
      match: { is_buy: true, quantity: 1000, value: 5_000_000, top_share: null },
      typeName: null,
      typeId: 34,
      placeName: null,
      ownerName: null,
    }).body,
    'Bought 1,000 × type 34 for 5.0 m ISK'
  )
})

const now = new Date('2026-12-20T18:00:00Z')
const compose = (m: { transaction_id: number }) => ({ subject: 'Large sell', body: `trade ${m.transaction_id}` })
const match = (transaction_id: number, rule_id: string, recent_alerts = 0) => ({
  transaction_id,
  rule_id,
  user_id: 'A',
  value: 1_000_000_000,
  recent_alerts,
})

test('one row per match per channel, carrying the rule', () => {
  const rows = planTradeAlerts({
    matches: [match(1, 'r1'), match(2, 'r1')],
    targetsByRule: new Map([
      [
        'r1',
        [
          { id: 'c1', user_id: 'A' },
          { id: 'c2', user_id: 'A' },
        ],
      ],
    ]),
    compose,
    now,
  })
  assert.deepEqual(
    rows.map((r) => [r.source, r.discord_channel_id, r.rule_id]),
    [
      ['trade:1', 'c1', 'r1'],
      ['trade:1', 'c2', 'r1'],
      ['trade:2', 'c1', 'r1'],
      ['trade:2', 'c2', 'r1'],
    ]
  )
  assert.equal(rows[0].scheduled_at, now.toISOString())
})

test('past the hourly limit the rest fold into one digest', () => {
  const rows = planTradeAlerts({
    matches: [match(1, 'r1', 3), match(2, 'r1', 3), match(3, 'r1', 3), match(4, 'r1', 3)],
    targetsByRule: new Map([['r1', [{ id: 'c1', user_id: 'A' }]]]),
    compose,
    now,
  })
  assert.deepEqual(
    rows.map((r) => r.source),
    ['trade:1', 'trade:2', tradeDigestSource('r1', now)]
  )
  assert.equal(rows[2].body, '…and 2 more large trades, 2.00 b ISK in all')
})

test('a rule with no live channel plans nothing', () => {
  assert.deepEqual(planTradeAlerts({ matches: [match(1, 'r1')], targetsByRule: new Map(), compose, now }), [])
})
