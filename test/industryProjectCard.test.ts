// The link-preview card of an industry project: the pure half
// (src/app/industry/project/[projectId]/card/cardModel.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildText,
  cardNeeds,
  componentBars,
  componentsText,
  deliveredPercent,
  projectDescription,
} from '../src/app/industry/project/[projectId]/card/cardModel.ts'

const FACTORY = 21955
const LAB = 21953
const MARINES = 3810

const bill = [
  { typeId: LAB, quantity: 10, buildable: true, position: 1 },
  { typeId: FACTORY, quantity: 10, buildable: true, position: 0 },
  { typeId: MARINES, quantity: 200, buildable: false, position: 2 },
]

const prices = { [FACTORY]: 100, [LAB]: 300, [MARINES]: 1 }

test('one bar for each need of the bill, the most valuable first', () => {
  // Laboratories: 10 x 300 = 3,000 ISK. Factories: 10 x 100 = 1,000 ISK.
  // Marines: 200 x 1 = 200 ISK.
  const bars = componentBars(cardNeeds(bill, { [FACTORY]: 5, [MARINES]: 200 }, prices))
  assert.deepEqual(bars, [
    { typeId: LAB, variation: 'icon', length: 1, filled: 0 },
    { typeId: FACTORY, variation: 'icon', length: 1 / 3, filled: 0.5 },
    { typeId: MARINES, variation: 'icon', length: 200 / 3000, filled: 1 },
  ])
})

test('the full part of a bar never passes the need', () => {
  const [lab] = componentBars(cardNeeds(bill, { [LAB]: 25 }, prices))
  assert.equal(lab.filled, 1)
})

test('a component with no price has the shortest bar, after the priced ones', () => {
  const bars = componentBars(cardNeeds(bill, {}, { [FACTORY]: 100 }))
  assert.deepEqual(
    bars.map((b) => [b.typeId, b.length]),
    [
      [FACTORY, 1],
      [LAB, 0],
      [MARINES, 0],
    ]
  )
})

test('with no price at all the bars are by units, in the order of the bill', () => {
  const units = [
    { typeId: LAB, quantity: 5, buildable: true, position: 1 },
    { typeId: FACTORY, quantity: 5, buildable: true, position: 0 },
    { typeId: MARINES, quantity: 20, buildable: true, position: 2 },
  ]
  assert.deepEqual(
    componentBars(cardNeeds(units, {}, {})).map((b) => [b.typeId, b.length]),
    [
      [MARINES, 1],
      [FACTORY, 0.25],
      [LAB, 0.25],
    ]
  )
})

test('a material that is bought has a bar too', () => {
  assert.deepEqual(
    componentBars(cardNeeds([{ typeId: MARINES, quantity: 1, buildable: false, position: 0 }], {}, prices)),
    [{ typeId: MARINES, variation: 'icon', length: 1, filled: 0 }]
  )
})

test('the percent is by value, over every need of the bill', () => {
  // All factories and marines (1,200 ISK) of 4,200 ISK.
  const needs = cardNeeds(bill, { [FACTORY]: 10, [MARINES]: 200 }, prices)
  assert.equal(deliveredPercent(needs), '28.6%')
})

test('a component is complete when the units in hand cover the need', () => {
  assert.equal(componentsText(cardNeeds(bill, { [FACTORY]: 12, [LAB]: 9 }, prices)), '1 of 3 components complete')
  assert.equal(
    componentsText(
      cardNeeds([{ typeId: MARINES, quantity: 1, buildable: false, position: 0 }], { [MARINES]: 1 }, prices)
    ),
    '1 of 1 component complete'
  )
  assert.equal(componentsText([]), null)
})

test('the build is named with its corporation when it has one', () => {
  assert.equal(buildText('Sotiyo', "Big Brother's Holdings Inc."), "Sotiyo build of Big Brother's Holdings Inc.")
  assert.equal(buildText('Sotiyo', null), 'Sotiyo build')
})

test('the description of the chat embed', () => {
  assert.equal(
    projectDescription('Sotiyo', 'Corp', cardNeeds(bill, { [FACTORY]: 10 }, prices)),
    'Sotiyo build of Corp: 23.8% delivered, 1 of 3 components complete.'
  )
})
