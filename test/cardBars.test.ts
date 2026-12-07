// The bars of a link-preview card: the pure half (src/app/cardBars.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  barColumns,
  barGrid,
  barPercent,
  barPixels,
  BARS_HEIGHT,
  BARS_WIDTH,
  COLUMN_GAP,
  MAX_BARS,
  MIN_BAR,
} from '../src/app/cardBars.ts'

test('a few bars are one column of tall rows', () => {
  assert.deepEqual(barGrid(3), { columns: 1, rows: 3, rowHeight: 40, columnWidth: BARS_WIDTH })
  assert.equal(barGrid(8).columns, 1)
})

test('more bars are two columns, with rows that fill the height', () => {
  const grid = barGrid(15)
  assert.equal(grid.columns, 2)
  assert.equal(grid.rows, 8)
  assert.equal(grid.rowHeight, 40)
  assert.equal(grid.columnWidth, (BARS_WIDTH - COLUMN_GAP) / 2)
  assert.equal(barGrid(24).rowHeight, Math.floor(BARS_HEIGHT / 12))
})

test('the most bars the card takes fit in its height', () => {
  const grid = barGrid(MAX_BARS)
  assert.equal(grid.columns, 2)
  assert.ok(grid.rows * grid.rowHeight <= BARS_HEIGHT)
})

test('no bar is still a grid', () => {
  assert.deepEqual(barGrid(0), { columns: 1, rows: 1, rowHeight: 40, columnWidth: BARS_WIDTH })
  assert.deepEqual(barColumns([]), [])
})

test('the bars are read column by column', () => {
  assert.deepEqual(barColumns([1, 2, 3]), [[1, 2, 3]])
  assert.deepEqual(barColumns([1, 2, 3, 4, 5, 6, 7, 8, 9]), [
    [1, 2, 3, 4, 5],
    [6, 7, 8, 9],
  ])
})

test('the track is as long as the part is worth, and the full part is its share', () => {
  assert.deepEqual(barPixels({ length: 1, filled: 0.5 }, 200), { track: 200, fill: 100 })
  assert.deepEqual(barPixels({ length: 0.25, filled: 1 }, 200), { track: 50, fill: 50 })
  assert.deepEqual(barPixels({ length: 0.5, filled: 0 }, 200), { track: 100, fill: 0 })
})

test('a part that is worth almost nothing still has a bar', () => {
  assert.deepEqual(barPixels({ length: 0, filled: 0 }, 200), { track: MIN_BAR, fill: 0 })
  assert.deepEqual(barPixels({ length: 0.001, filled: 1 }, 200), { track: MIN_BAR, fill: MIN_BAR })
})

test('a small delivery shows, and values out of range are held', () => {
  assert.deepEqual(barPixels({ length: 1, filled: 0.001 }, 200), { track: 200, fill: 1 })
  assert.deepEqual(barPixels({ length: 2, filled: 3 }, 200), { track: 200, fill: 200 })
})

test('the percent beside a bar reads 100% only for a complete part', () => {
  assert.equal(barPercent(0), '0%')
  assert.equal(barPercent(0.454), '45%')
  assert.equal(barPercent(0.999), '99%')
  assert.equal(barPercent(1), '100%')
  assert.equal(barPercent(1.5), '100%')
})
