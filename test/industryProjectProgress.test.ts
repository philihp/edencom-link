// Progress of an industry project: the parts of a bar, the overall bar by
// value and the cost to buy (src/app/industry/project/progress.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  billValue,
  costToBuy,
  needParts,
  overallParts,
  overallProgress,
  share,
  type NeedCounts,
} from '../src/app/industry/project/progress.ts'

const need = (over: Partial<NeedCounts> & { quantity: number }): NeedCounts => ({
  buildable: true,
  inHand: 0,
  locked: 0,
  tentative: 0,
  price: 100,
  ...over,
})

test('a need with nothing done is all open', () => {
  assert.deepEqual(needParts(need({ quantity: 677 })), {
    whole: 677,
    delivered: 0,
    inBuild: 0,
    called: 0,
    open: 677,
  })
})

test('the four parts add up to the need', () => {
  assert.deepEqual(needParts(need({ quantity: 100, inHand: 40, locked: 25, tentative: 10 })), {
    whole: 100,
    delivered: 40,
    inBuild: 25,
    called: 10,
    open: 25,
  })
})

test('too much delivered shows the bar as full and no more', () => {
  assert.deepEqual(needParts(need({ quantity: 100, inHand: 130, locked: 20, tentative: 5 })), {
    whole: 100,
    delivered: 100,
    inBuild: 0,
    called: 0,
    open: 0,
  })
})

test('two builds that are too many fill the bar, and a call that no longer fits has no part', () => {
  assert.deepEqual(needParts(need({ quantity: 100, inHand: 30, locked: 90, tentative: 15 })), {
    whole: 100,
    delivered: 30,
    inBuild: 70,
    called: 0,
    open: 0,
  })
})

test('a call takes only what is open', () => {
  assert.deepEqual(needParts(need({ quantity: 100, inHand: 30, locked: 50, tentative: 45 })), {
    whole: 100,
    delivered: 30,
    inBuild: 50,
    called: 20,
    open: 0,
  })
})

test('a negative count is nothing', () => {
  assert.deepEqual(needParts(need({ quantity: 10, inHand: -3, locked: -1, tentative: -2 })), {
    whole: 10,
    delivered: 0,
    inBuild: 0,
    called: 0,
    open: 10,
  })
})

const needs: NeedCounts[] = [
  need({ quantity: 100, inHand: 40, locked: 25, tentative: 10, price: 10 }),
  need({ quantity: 50, inHand: 50, price: 4 }),
  need({ quantity: 20, price: null }),
  need({ quantity: 1000, buildable: false, inHand: 200, price: 2 }),
]

test('the overall bar counts units of every need, the bought materials included', () => {
  assert.deepEqual(overallParts(needs), { whole: 1170, delivered: 290, inBuild: 25, called: 10, open: 845 })
  assert.deepEqual(overallParts([]), { whole: 0, delivered: 0, inBuild: 0, called: 0, open: 0 })
})

test('the overall bar weighs each unit by the Jita split of its type', () => {
  // Needs with a price: 100 units at 10 ISK, 50 at 4 ISK and 1,000 at 2 ISK.
  const overall = overallProgress(needs)
  assert.equal(overall.by, 'value')
  assert.deepEqual(overall.parts, {
    whole: 100 * 10 + 50 * 4 + 1000 * 2,
    delivered: 40 * 10 + 50 * 4 + 200 * 2,
    inBuild: 25 * 10,
    called: 10 * 10,
    open: 25 * 10 + 800 * 2,
  })
  // The units stay beside it, and the need with no price is counted.
  assert.deepEqual(overall.units, overallParts(needs))
  assert.equal(overall.unpriced, 1)
})

test('many cheap units do not fill a bar by value', () => {
  const overall = overallProgress([
    need({ quantity: 2000, inHand: 2000, price: 1 }),
    need({ quantity: 10, inHand: 0, price: 9800 }),
  ])
  // 2,000 of 2,010 units are in hand, and 2% of the value.
  assert.equal(share(overall.units.delivered, overall.units.whole) > 0.99, true)
  assert.equal(share(overall.parts.delivered, overall.parts.whole), 0.02)
})

test('with no price at all the overall bar counts units', () => {
  const overall = overallProgress([need({ quantity: 10, inHand: 4, price: null })])
  assert.equal(overall.by, 'units')
  assert.deepEqual(overall.parts, { whole: 10, delivered: 4, inBuild: 0, called: 0, open: 6 })
  assert.equal(overall.unpriced, 0)
})

test('a material that is bought is in the bar by value, by-hand stock included', () => {
  const overall = overallProgress([need({ quantity: 1000, buildable: false, inHand: 200, price: 2 })])
  assert.equal(overall.by, 'value')
  assert.equal(overall.parts.whole, 2000)
  assert.equal(overall.parts.delivered, 400)
})

test('a share is a fraction of the whole, and nothing of nothing is zero', () => {
  assert.equal(share(90, 180), 0.5)
  assert.equal(share(0, 0), 0)
})

test('the cost to buy is the called and the open units at Jita split', () => {
  // 35 units at 10, nothing of the finished need, 20 units with no price,
  // 800 units at 2.
  assert.deepEqual(costToBuy(needs), { units: 855, isk: 1950, unpriced: 1 })
})

test('a need with no price and nothing to buy is not counted as having no price', () => {
  assert.deepEqual(costToBuy([need({ quantity: 5, inHand: 5, price: null })]), { units: 0, isk: 0, unpriced: 0 })
})

test('the bill value is every need at Jita split, the bought materials included', () => {
  assert.deepEqual(billValue(needs), { units: 1170, isk: 100 * 10 + 50 * 4 + 1000 * 2, unpriced: 1 })
})
