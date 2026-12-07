// The link-preview card of an industry project: the pure half
// (src/app/industry/project/[projectId]/card/cardModel.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildText,
  cardNeeds,
  componentIcons,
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

test('one icon for each component that pilots build, in the order of the bill', () => {
  const icons = componentIcons(cardNeeds(bill, {}, prices))
  assert.deepEqual(
    icons.map((i) => [i.typeId, i.count, i.variation]),
    [
      [FACTORY, 10, 'icon'],
      [LAB, 10, 'icon'],
    ]
  )
})

test('the percent is by value, over the components that pilots build', () => {
  // All factories (1,000 ISK) of 4,000 ISK; the marines do not count.
  const needs = cardNeeds(bill, { [FACTORY]: 10, [MARINES]: 200 }, prices)
  assert.equal(deliveredPercent(needs), '25%')
})

test('a component is complete when the units in hand cover the need', () => {
  assert.equal(componentsText(cardNeeds(bill, { [FACTORY]: 12, [LAB]: 9 }, prices)), '1 of 2 components complete')
  assert.equal(
    componentsText(cardNeeds([{ typeId: MARINES, quantity: 1, buildable: false, position: 0 }], {}, prices)),
    null
  )
})

test('the build is named with its corporation when it has one', () => {
  assert.equal(buildText('Sotiyo', "Big Brother's Holdings Inc."), "Sotiyo build of Big Brother's Holdings Inc.")
  assert.equal(buildText('Sotiyo', null), 'Sotiyo build')
})

test('the description of the chat embed', () => {
  assert.equal(
    projectDescription('Sotiyo', 'Corp', cardNeeds(bill, { [FACTORY]: 10 }, prices)),
    'Sotiyo build of Corp: 25% delivered, 1 of 2 components complete.'
  )
})
