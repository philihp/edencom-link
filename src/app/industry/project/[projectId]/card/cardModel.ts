// The pure half of a project's link-preview card (docs/industry-project/
// design.md section 8): which components it draws, and how the chat embed
// describes the project. No I/O, so it is unit-tested
// (test/industryProjectCard.test.ts). ./loadCard.ts does the reads and
// ./route.tsx the drawing.
import { ascend, filter, map, sortWith } from 'ramda'

import { type StackIcon, MAX_STACKS } from '../../../../asset/[locationId]/card/cardModel.ts'
import { metaColor } from '../../../../ship/[itemId]/card/cardModel.ts'
import { formatPercent } from '../../format.ts'
import { overallProgress, share, type NeedCounts } from '../../progress.ts'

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

const inBillOrder = sortWith<CardNeed>([ascend((n) => n.position), ascend((n) => n.typeId)])

// One icon for each component that pilots build, in the order of the bill,
// with the units that the build needs.
export const componentIcons = (needs: readonly CardNeed[]): StackIcon[] =>
  map(
    (n): StackIcon => ({ typeId: n.typeId, count: n.counts.quantity, color: metaColor(null), variation: 'icon' }),
    inBillOrder(filter(isBuilt, [...needs])).slice(0, MAX_STACKS)
  )

// The overall bar as a percent: by value, as on the page.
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
