// Unit coverage for the HiveLift payload mapping (src/hivelift.ts). No network:
// these pin how the two responses the service's calculator reads become our
// shapes, and that a payload with no total is never read as a 0 ISK quote.
import assert from 'node:assert/strict'
import test from 'node:test'

import { mapHiveliftQuote, mapHiveliftRoute } from '../src/hivelift.ts'

// A row of GET /api/routes/public, as served 2026-12-25.
const ROW = {
  id: 18,
  name: 'C-J6MT - 1st Taj Mahgoon → Jita IV - Moon 4 - Caldari Navy Assembly Plant',
  startSystem: 'C-J6MT - 1st Taj Mahgoon',
  endSystem: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
  startSystemId: '30000772',
  endSystemId: '30000142',
  startRegionName: 'Insmother',
  endRegionName: 'The Forge',
  maxVolumeM3: 350000,
  isFlatRate: false,
  fullLoadPriceIsk: 245000000,
  pricePerM3Isk: 700,
  collateralFeePercent: 0.5,
  isDefault: false,
  closesAt: null,
  closed: false,
}

test('a route row maps to our names, with system ids as numbers', () => {
  assert.deepEqual(mapHiveliftRoute(ROW), {
    id: 18,
    originName: 'C-J6MT - 1st Taj Mahgoon',
    destinationName: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
    originSystemId: 30000772,
    destinationSystemId: 30000142,
    maxVolumeM3: 350000,
    isFlatRate: false,
    pricePerM3Isk: 700,
    fullLoadPriceIsk: 245000000,
    collateralFeePercent: 0.5,
    closed: false,
    closesAt: null,
  })
})

test('a row with fields absent maps to safe values', () => {
  const route = mapHiveliftRoute({ id: 5, closed: true, closesAt: '2026-12-31T00:00:00.000Z' })
  assert.equal(route.originName, '')
  assert.equal(route.destinationSystemId, null)
  assert.equal(route.maxVolumeM3, null)
  assert.equal(route.collateralFeePercent, 0)
  assert.equal(route.closed, true)
  assert.equal(route.closesAt, '2026-12-31T00:00:00.000Z')
})

// POST /api/calculate for 1,000 m³ with 5b collateral and rush on route 18:
// the collateral surcharge is above the freight, so it is the reward, and
// the rush fee is added.
test('a quote maps with the rush fee inside the total', () => {
  assert.deepEqual(
    mapHiveliftQuote({
      minimumRewardApplied: false,
      pricingMode: 'per_m3',
      volumeM3: 1000,
      collateralIsk: 5000000000,
      basePriceIsk: 700000,
      collateralSurchargeIsk: 25000000,
      totalIsk: 275000000,
      rushBonusIsk: 250000000,
      rush: true,
    }),
    {
      baseIsk: 700000,
      collateralSurchargeIsk: 25000000,
      rushFeeIsk: 250000000,
      totalIsk: 275000000,
      minimumRewardApplied: false,
    }
  )
})

test('a payload with no total is not a quote', () => {
  assert.equal(mapHiveliftQuote({ error: 'Route not found.' }), null)
  assert.equal(mapHiveliftQuote({ totalIsk: '5000000' }), null)
})
