import assert from 'node:assert/strict'
import test from 'node:test'

import { contractRuleOf, parseIsk, ruleLabel, tradeRuleOf } from '../src/app/account/settings/alertRule.ts'

test('parseIsk reads the figures players type', () => {
  assert.equal(parseIsk('100m'), 100_000_000)
  assert.equal(parseIsk('2.5b'), 2_500_000_000)
  assert.equal(parseIsk(' 750 K '), 750_000)
  assert.equal(parseIsk('1,500,000'), 1_500_000)
  assert.equal(parseIsk(''), null)
  assert.ok(Number.isNaN(parseIsk('lots')))
})

test('ruleLabel says a trade rule in short', () => {
  assert.equal(
    ruleLabel({ kind: 'trade', side: 'sell', percentile: '95.0', min_isk: '100000000.00', include_corp: true }),
    'sells · 95th pct · ≥ 100 m · corp'
  )
  assert.equal(
    ruleLabel({ kind: 'trade', side: 'both', percentile: null, min_isk: 2_500_000_000, include_corp: false }),
    'buys and sells · ≥ 2.5 b'
  )
  assert.equal(
    ruleLabel({ kind: 'mercenary-den', side: null, percentile: null, min_isk: null, include_corp: false }),
    'den reinforced'
  )
})

const input = { side: 'sell', percentile: '95', minIsk: '', includeCorp: false, channelId: null }

test('tradeRuleOf makes the row', () => {
  assert.deepEqual(tradeRuleOf({ ...input, minIsk: '100m', channelId: 'c1' }), {
    row: {
      kind: 'trade',
      side: 'sell',
      percentile: 95,
      min_isk: 100_000_000,
      include_corp: false,
      discord_channel_id: 'c1',
    },
  })
})

test('tradeRuleOf refuses what the database would', () => {
  assert.ok('error' in tradeRuleOf({ ...input, side: 'trade' }))
  assert.ok('error' in tradeRuleOf({ ...input, percentile: '40' }))
  assert.ok('error' in tradeRuleOf({ ...input, percentile: '100' }))
  assert.ok('error' in tradeRuleOf({ ...input, minIsk: 'lots' }))
  assert.ok('error' in tradeRuleOf({ ...input, percentile: '', minIsk: '' }))
})

test('ruleLabel says a contract rule in short', () => {
  const base = { kind: 'contract', side: null, percentile: null, include_corp: false }
  assert.equal(ruleLabel({ ...base, min_isk: '0', contract_events: ['delivered'] }), 'contracts delivered')
  assert.equal(
    ruleLabel({ ...base, min_isk: 1e9, contract_events: ['delivered', 'completed'], include_corp: true }),
    'contracts delivered, completed · ≥ 1 b · corp'
  )
})

test('contractRuleOf makes the row and refuses what the database would', () => {
  assert.deepEqual(
    contractRuleOf({ events: ['failed', 'delivered'], minIsk: '', includeCorp: false, channelId: null }),
    {
      row: {
        kind: 'contract',
        contract_events: ['delivered', 'failed'],
        min_isk: 0,
        include_corp: false,
        discord_channel_id: null,
      },
    }
  )
  const big = contractRuleOf({ events: ['delivered'], minIsk: '2.5b', includeCorp: true, channelId: 'c' })
  assert.equal('row' in big ? big.row.min_isk : null, 2.5e9)
  assert.ok('error' in contractRuleOf({ events: [], minIsk: '', includeCorp: false, channelId: null }))
  assert.ok('error' in contractRuleOf({ events: ['delivered'], minIsk: 'lots', includeCorp: false, channelId: null }))
})
