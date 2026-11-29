// Planetary industry, measured by what leaves the planet through its customs
// office (docs/industry-flow/design.md section 3.2a; the owner's rule,
// 2026-11-29).
//
// Two records, each with a gap:
//   - The asset history names the types. Exported PI waits in the customs
//     office until it is hauled, and a stack that appears or grows there is
//     an export of that many units. But assets are pulled every 6 hours, so an
//     export hauled away before the next pull is never seen.
//   - The journal sees every crossing. Each export pays
//     `planetary_export_tax`, each import `planetary_import_tax`, but in ISK
//     only. The tax is the office's rate × a fixed base value per tier × units
//     (an import pays half the export rate).
//
// So the types come from the assets and the totals from the tax: for each
// character, the rate is read off the pulls where the tax and the seen exports
// line up, and the seen exports are scaled up to what the tax says left the
// planets. A factory planet is a mode of production, so an import is an
// input, not negative income; its types are not known yet, so only its tax is
// counted here.
//
// Pure: no I/O, no Date.now().
import { groupBy, reduce, sortBy, values } from 'ramda'

export type PiTier = 0 | 1 | 2 | 3 | 4

// SDE categories: raw planetary resources (P0) and commodities (P1–P4).
const PLANETARY_RESOURCES = 42
const PLANETARY_COMMODITIES = 43

// The tier of a PI type, from the SDE: P0 is category 42, and the category
// 43 groups name their tier ("Refined Commodities - Tier 2").
export const piTierOf = ({
  categoryID,
  groupName,
}: {
  categoryID: number | null
  groupName: string | null
}): PiTier | null => {
  if (categoryID === PLANETARY_RESOURCES) return 0
  if (categoryID !== PLANETARY_COMMODITIES) return null
  const tier = Number(/tier\s*(\d)/i.exec(groupName ?? '')?.[1])
  return tier >= 1 && tier <= 4 ? (tier as PiTier) : null
}

// The base value per unit the customs office taxes, per tier.
export const EXPORT_BASE: Readonly<Record<PiTier, number>> = { 0: 5, 1: 400, 2: 7_200, 3: 60_000, 4: 1_200_000 }
// An import pays half the export rate.
export const IMPORT_FACTOR = 0.5

// How far apart a character's asset pulls are (every 6h, per character).
export const PULL_INTERVAL = 6 * 3_600_000

// One version row of a PI stack sitting in a customs office.
export type PocoVersion = {
  itemId: string
  registrationId: string
  typeId: number
  quantity: number
  validFrom: number
}

// An export seen in the assets: `units` of a type arrived at a customs office
// at the pull `at`.
export type PiExport = { registrationId: string; typeId: number; units: number; at: number }

// The exports the asset history shows: a stack's first version is an export of
// its whole quantity, and each later version that grew is an export of the
// growth. A shrink is a haul, not an export, and counts nothing.
export const exportsFromVersions = (versions: readonly PocoVersion[]): PiExport[] =>
  values(groupBy((v: PocoVersion) => v.itemId, versions)).flatMap(
    (stack) =>
      sortBy((v: PocoVersion) => v.validFrom, stack ?? []).reduce(
        (acc: { last: number; out: PiExport[] }, v) => {
          const grew = v.quantity - acc.last
          if (grew > 0)
            acc.out.push({ registrationId: v.registrationId, typeId: v.typeId, units: grew, at: v.validFrom })
          return { last: v.quantity, out: acc.out }
        },
        { last: 0, out: [] }
      ).out
  )

// A planetary tax row from a character's journal: `amount` is what was paid
// (positive), `kind` which way the goods crossed.
export type PiTax = { registrationId: string; at: number; amount: number; kind: 'export' | 'import' }

const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null
  const sorted = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// The customs rate a character pays, read off each pull where exports were
// seen: the export tax paid since the pull before, over the base value of what
// the pull saw arrive. A haul inside the interval makes a pull read high, so
// the median of the pulls is the rate. Null with no such pull.
export const rateCandidates = (
  exports: readonly PiExport[],
  taxes: readonly PiTax[],
  tierOf: (typeId: number) => PiTier | null
): number[] => {
  const pulls = values(groupBy((e: PiExport) => `${e.registrationId}@${e.at}`, exports))
  return pulls.flatMap((pull) => {
    const first = (pull ?? [])[0]
    if (!first) return []
    const base = (pull ?? []).reduce((sum, e) => {
      const tier = tierOf(e.typeId)
      return tier == null ? sum : sum + e.units * EXPORT_BASE[tier]
    }, 0)
    const tax = taxes
      .filter(
        (t) =>
          t.kind === 'export' &&
          t.registrationId === first.registrationId &&
          t.at > first.at - PULL_INTERVAL &&
          t.at <= first.at
      )
      .reduce((sum, t) => sum + t.amount, 0)
    return base > 0 && tax > 0 ? [tax / base] : []
  })
}

export type PiTypeLine = {
  typeId: number
  // Units the assets saw arrive.
  seen: number
  // Units after scaling up to the tax: what left the planets.
  units: number
}

export type PiSummary = {
  types: PiTypeLine[]
  // Export and import tax paid in the window.
  exportTax: number
  importTax: number
  // How much of the export tax the seen exports explain (0–1), at the rate
  // read off the pulls; null when no rate could be read.
  coverage: number | null
  // The customs rate used, as a fraction; null when none could be read.
  rate: number | null
}

// The window's PI: exports seen in [t0, t1), scaled up per character to the
// export tax that character paid in the same window. A character whose own
// pulls give no rate takes the median of everyone's; with no rate at all the
// seen exports stand as they are and coverage is null.
export const summarizePi = (
  exports: readonly PiExport[],
  taxes: readonly PiTax[],
  tierOf: (typeId: number) => PiTier | null,
  t0: number,
  t1: number
): PiSummary => {
  const inWindow = <T extends { at: number }>(xs: readonly T[]) => xs.filter((x) => x.at >= t0 && x.at < t1)
  const seen = inWindow(exports)
  const paid = inWindow(taxes)
  const all = rateCandidates(exports, taxes, tierOf)
  const globalRate = median(all)

  const regs = [...new Set([...seen.map((e) => e.registrationId), ...paid.map((t) => t.registrationId)])]
  const baseOf = (es: readonly PiExport[]) =>
    es.reduce((sum, e) => {
      const tier = tierOf(e.typeId)
      return tier == null ? sum : sum + e.units * EXPORT_BASE[tier]
    }, 0)

  const perReg = regs.map((reg) => {
    const mine = seen.filter((e) => e.registrationId === reg)
    const tax = paid.filter((t) => t.registrationId === reg && t.kind === 'export').reduce((s, t) => s + t.amount, 0)
    const rate =
      median(
        rateCandidates(
          exports.filter((e) => e.registrationId === reg),
          taxes.filter((t) => t.registrationId === reg),
          tierOf
        )
      ) ?? globalRate
    const base = baseOf(mine)
    // The base value the tax says left: never less than what was seen.
    const taxedBase = rate != null && rate > 0 ? tax / rate : null
    const scale = taxedBase != null && base > 0 ? Math.max(1, taxedBase / base) : 1
    return { mine, scale, base, taxedBase }
  })

  const types = reduce(
    (acc: Map<number, PiTypeLine>, { mine, scale }: (typeof perReg)[number]) => {
      mine.forEach((e) => {
        const line = acc.get(e.typeId) ?? { typeId: e.typeId, seen: 0, units: 0 }
        line.seen += e.units
        line.units += e.units * scale
        acc.set(e.typeId, line)
      })
      return acc
    },
    new Map<number, PiTypeLine>(),
    perReg
  )

  const seenBase = perReg.reduce((s, r) => s + r.base, 0)
  const taxedBase = perReg.reduce((s, r) => s + (r.taxedBase ?? r.base), 0)
  const sum = (kind: PiTax['kind']) => paid.filter((t) => t.kind === kind).reduce((s, t) => s + t.amount, 0)

  return {
    types: sortBy((l: PiTypeLine) => -l.units, [...types.values()]),
    exportTax: sum('export'),
    importTax: sum('import'),
    coverage: globalRate == null ? null : taxedBase > 0 ? Math.min(1, seenBase / taxedBase) : null,
    rate: globalRate,
  }
}
