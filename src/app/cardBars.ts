// The bars of a link-preview card (summaryCard.tsx): one small progress bar
// for each part of a whole, with a length that shows what the part is worth.
// The card of an industry project draws its components this way. Pure: no
// I/O and no JSX, so it is unit-tested (test/cardBars.test.ts).
import { splitEvery } from 'ramda'

import type { IconVariation } from './iconVariation.ts'

export type CardBar = {
  typeId: number
  // Which artwork the image server holds for the type (iconVariation.ts).
  variation: IconVariation
  // The length of the bar, 0 to 1: 1 for the part that is worth the most.
  length: number
  // How much of the bar is full, 0 to 1.
  filled: number
}

// The space the card has for the bars, in pixels: the width of its right
// side, and the height between the subtitle and the foot.
export const BARS_WIDTH = 760
export const BARS_HEIGHT = 330
export const COLUMN_GAP = 28

const MAX_ROW_HEIGHT = 40
const MIN_ROW_HEIGHT = 22
// One column holds this many bars before a second column starts.
const ONE_COLUMN = 8
const COLUMNS = 2

// The most bars the card has room for: two columns of rows at their
// smallest height.
export const MAX_BARS = COLUMNS * Math.floor(BARS_HEIGHT / MIN_ROW_HEIGHT)

export type BarGrid = { columns: number; rows: number; rowHeight: number; columnWidth: number }

// How `count` bars are set out: one column for a few, two for more, and a
// row height that makes the rows fill the space, between two limits.
export const barGrid = (count: number): BarGrid => {
  const columns = count > ONE_COLUMN ? COLUMNS : 1
  const rows = Math.max(1, Math.ceil(count / columns))
  return {
    columns,
    rows,
    rowHeight: Math.max(MIN_ROW_HEIGHT, Math.min(MAX_ROW_HEIGHT, Math.floor(BARS_HEIGHT / rows))),
    columnWidth: Math.floor((BARS_WIDTH - (columns - 1) * COLUMN_GAP) / columns),
  }
}

// The bars column by column: the first column is read to its end, then the
// second.
export const barColumns = <T>(bars: readonly T[]): T[][] => splitEvery(barGrid(bars.length).rows, [...bars])

// The shortest bar that can still be seen.
export const MIN_BAR = 6

const unit = (n: number): number => Math.max(0, Math.min(1, n))

// The bar in pixels: its track, and the full part of it. A part that has a
// delivery shows at least one pixel of it.
export const barPixels = (
  bar: Pick<CardBar, 'length' | 'filled'>,
  longest: number
): { track: number; fill: number } => {
  const track = Math.max(MIN_BAR, Math.round(unit(bar.length) * longest))
  const filled = unit(bar.filled)
  return { track, fill: filled > 0 ? Math.max(1, Math.round(filled * track)) : 0 }
}

// "45%" beside a bar. A part that is not complete never reads 100%.
export const barPercent = (filled: number): string => {
  const clamped = unit(filled)
  return `${clamped < 1 ? Math.min(99, Math.round(clamped * 100)) : 100}%`
}
