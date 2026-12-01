// Progress of an industry project: the parts of a bar, the overall bar in
// units and the cost to buy (src/app/industry/project/progress.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  billValue,
  costToBuy,
  needParts,
  overallParts,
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

test('the overall bar counts units of the components that pilots build', () => {
  assert.deepEqual(overallParts(needs), { whole: 170, delivered: 90, inBuild: 25, called: 10, open: 45 })
  assert.deepEqual(overallParts([]), { whole: 0, delivered: 0, inBuild: 0, called: 0, open: 0 })
})

test('a share is a fraction of the whole, and nothing of nothing is zero', () => {
  assert.equal(share(90, 180), 0.5)
  assert.equal(share(0, 0), 0)
})

test('the cost to buy is the called and the open units at Jita split', () => {
  // 35 units at 10, nothing of the finished need, 20 units with no price.
  assert.deepEqual(costToBuy(needs), { units: 55, isk: 350, unpriced: 1 })
})

test('a need with no price and nothing to buy is not counted as having no price', () => {
  assert.deepEqual(costToBuy([need({ quantity: 5, inHand: 5, price: null })]), { units: 0, isk: 0, unpriced: 0 })
})

test('the bill value is every need at Jita split, the bought materials included', () => {
  assert.deepEqual(billValue(needs), { units: 1170, isk: 100 * 10 + 50 * 4 + 1000 * 2, unpriced: 1 })
})
