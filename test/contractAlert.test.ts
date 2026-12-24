import assert from 'node:assert/strict'
import test from 'node:test'

import {
  composeContractAlert,
  contractEvent,
  contractValue,
  matchContractRules,
  MAX_CONTRACT_ALERTS_PER_HOUR,
  planContractAlerts,
  ruleHears,
} from '../src/jobs/contractAlert.js'

const now = new Date('2026-12-24T03:00:00Z')

test('contractEvent maps a move to its event', () => {
  assert.equal(contractEvent('courier', 'finished'), 'delivered')
  assert.equal(contractEvent('courier', 'finished_contractor'), 'delivered')
  assert.equal(contractEvent('courier', 'failed'), 'failed')
  assert.equal(contractEvent('courier', 'in_progress'), null)
  assert.equal(contractEvent('item_exchange', 'finished'), 'completed')
  assert.equal(contractEvent('auction', 'finished_issuer'), 'completed')
  assert.equal(contractEvent('item_exchange', 'failed'), null)
  assert.equal(contractEvent('loan', 'finished'), null)
})

test('contractValue: collateral for a courier, ISK that changed hands otherwise', () => {
  assert.equal(contractValue({ type: 'courier', collateral: '1200000000.00', reward: 30e6 }), 1.2e9)
  assert.equal(contractValue({ type: 'courier', collateral: null }), 0)
  assert.equal(contractValue({ type: 'item_exchange', price: 8e9, reward: null }), 8e9)
  assert.equal(contractValue({ type: 'item_exchange', price: 0, reward: 5e6 }), 5e6)
})

const rule = {
  id: 'r1',
  user_id: 'u1',
  discord_channel_id: null,
  contract_events: ['delivered'],
  min_isk: 0,
  include_corp: false,
  created_at: '2026-12-01T00:00:00Z',
}
const alert = { contract_id: 7, event: 'delivered', value: 1e9, at: '2026-12-24T01:00:00Z' }

test('ruleHears checks events, limit, age, rule time and corp', () => {
  assert.equal(ruleHears(rule, alert, 'character', now), true)
  assert.equal(ruleHears(rule, { ...alert, event: 'completed' }, 'character', now), false)
  assert.equal(ruleHears({ ...rule, min_isk: '2000000000' }, alert, 'character', now), false)
  assert.equal(ruleHears(rule, { ...alert, at: '2026-12-22T00:00:00Z' }, 'character', now), false)
  assert.equal(ruleHears({ ...rule, created_at: '2026-12-24T02:00:00Z' }, alert, 'character', now), false)
  assert.equal(ruleHears(rule, alert, 'corp', now), false)
  assert.equal(ruleHears({ ...rule, include_corp: true }, alert, 'corp', now), true)
})

test('composeContractAlert writes a courier and a trade', () => {
  assert.deepEqual(
    composeContractAlert({
      alert: { event: 'delivered', value: 1.2e9, contract: { type: 'courier', title: 'ozone', reward: 30e6 } },
      startName: 'Jita IV - Moon 4',
      endName: 'C-J6MT - Home',
      ownerName: 'Pilot',
    }),
    {
      subject: 'Courier delivered',
      body: 'Courier delivered "ozone": Jita IV - Moon 4 → C-J6MT - Home, collateral 1.20 b ISK, reward 30.0 m ISK · Pilot',
    }
  )
  assert.equal(
    composeContractAlert({
      alert: { event: 'completed', value: 8e9, contract: { type: 'item_exchange', title: '', reward: null } },
      startName: null,
      endName: null,
      ownerName: 'Corp',
    }).body,
    'Contract completed: item exchange for 8.00 b ISK · Corp'
  )
})

test('planContractAlerts: one row per channel, seen sources skipped, digest past the limit', () => {
  const alerts = Array.from({ length: 7 }, (_, i) => ({ ...alert, contract_id: i + 1, value: (i + 1) * 1e9 }))
  const matches = matchContractRules([rule], alerts, 'character', now)
  assert.equal(matches[0].alert.contract_id, 7, 'largest first')
  const targetsByRule = new Map([
    [
      'r1',
      [
        { id: 'c1', user_id: 'u1' },
        { id: 'c2', user_id: 'u1' },
      ],
    ],
  ])
  const rows = planContractAlerts({
    matches,
    targetsByRule,
    seen: new Set(['u1:contract:7:delivered']),
    compose: () => ({ subject: 's', body: 'b' }),
    now,
  })
  const singles = rows.filter((r) => r.source.startsWith('contract:'))
  assert.equal(singles.length, MAX_CONTRACT_ALERTS_PER_HOUR * 2)
  assert.ok(!singles.some((r) => r.source === 'contract:7:delivered'))
  const digests = rows.filter((r) => r.source.startsWith('contract-digest:'))
  assert.equal(digests.length, 2)
  assert.equal(digests[0].body, '…and 1 more contract alert this hour')
  assert.equal(rows[0].rule_id, 'r1')
})

test('planContractAlerts: a rule with no channel makes nothing', () => {
  const matches = matchContractRules([rule], [alert], 'character', now)
  assert.deepEqual(
    planContractAlerts({ matches, targetsByRule: new Map(), compose: () => ({ subject: '', body: '' }), now }),
    []
  )
})
