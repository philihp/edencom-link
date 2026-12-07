// The pure half of a project's link-preview card (docs/industry-project/
// design.md section 8): the bar of each component, and how the chat embed
// describes the project. No I/O, so it is unit-tested
// (test/industryProjectCard.test.ts). ./loadCard.ts does the reads and
// ./route.tsx the drawing.
import { ascend, descend, filter, map, sortWith } from 'ramda'

import { type CardBar, MAX_BARS } from '../../../../cardBars.ts'
import { formatPercent } from '../../format.ts'
import { needParts, overallProgress, share, type NeedCounts } from '../../progress.ts'

// One need of the bill as the card reads it.
export type CardNeed = { typeId: number; position: number; counts: NeedCounts }

// The Jita split of every need, and the units in hand, as NeedCounts.
export const cardNeeds = (
  needs: ReadonlyArray<{ typeId: number; quantity: number; buildable: boolean; position: number }>,
  inHand: Readonly<Record<number, number>>,
  prices: Readonly<Record<number, number>>
): CardNeed[] =>
  map(
    (n): CardNeed => ({
      typeId: n.typeId,
      position: n.position,
      counts: {
        quantity: n.quantity,
        buildable: n.buildable,
        inHand: inHand[n.typeId] ?? 0,
        locked: 0,
        tentative: 0,
        price: prices[n.typeId] ?? null,
      },
    }),
    needs
  )

const isBuilt = (n: CardNeed): boolean => n.counts.buildable

const isComplete = (n: CardNeed): boolean => n.counts.inHand >= n.counts.quantity

// What the card weighs a component by: the Jita split of all its units, as
// the overall bar of the page does. When no component has a price, the units
// (the same fallback as overallProgress).
const worthBy =
  (by: 'value' | 'units') =>
  (n: CardNeed): number =>
    n.counts.quantity * (by === 'value' ? (n.counts.price ?? 0) : 1)

// One bar for each component that pilots build (the owner's rule,
// 2026-12-07). The length of a bar shows what the component is worth, so the
// costly components are the long bars; the full part of it is the share of
// its units in hand. The most valuable first, then the order of the bill. A
// component with no price has the shortest bar.
export const componentBars = (needs: readonly CardNeed[]): CardBar[] => {
  const built = filter(isBuilt, [...needs])
  const worth = worthBy(overallProgress(map((n) => n.counts, built)).by)
  const sorted = sortWith<CardNeed>([descend(worth), ascend((n) => n.position), ascend((n) => n.typeId)], built).slice(
    0,
    MAX_BARS
  )
  const most = sorted.length === 0 ? 0 : worth(sorted[0])
  return map(
    (n): CardBar => ({
      typeId: n.typeId,
      variation: 'icon',
      length: share(worth(n), most),
      filled: share(needParts(n.counts).delivered, n.counts.quantity),
    }),
    sorted
  )
}

// The overall figure: the percent of the total value that is delivered, over
// the components that pilots build, as the overall bar of the page.
export const deliveredPercent = (needs: readonly CardNeed[]): string => {
  const overall = overallProgress(map((n) => n.counts, needs))
  return formatPercent(share(overall.parts.delivered, overall.parts.whole))
}

// "3 of 15 components complete"
export const componentsText = (needs: readonly CardNeed[]): string | null => {
  const built = filter(isBuilt, [...needs])
  return built.length === 0
    ? null
    : `${filter(isComplete, built).length} of ${built.length} ${built.length === 1 ? 'component' : 'components'} complete`
}

// "Sotiyo build of Big Brother's Holdings Inc."
export const buildText = (productName: string, corporationName: string | null): string =>
  corporationName == null ? `${productName} build` : `${productName} build of ${corporationName}`

// The line under the title in a chat embed.
export const projectDescription = (
  productName: string,
  corporationName: string | null,
  needs: readonly CardNeed[]
): string => {
  const components = componentsText(needs)
  return `${buildText(productName, corporationName)}: ${deliveredPercent(needs)} delivered${components == null ? '' : `, ${components}`}.`
}
