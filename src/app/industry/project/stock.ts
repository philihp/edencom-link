// The stock of an industry project (docs/industry-project/design.md, section
// 10 "Stock"): the asset stacks that a project holds, where each one is, and
// what is free to allocate. A unit of stock is for one project at most; the
// database holds that rule (industry_project_stock and its functions), and
// this module only arranges what the owner's page shows.
//
// Pure: no I/O. The loader (load.ts) feeds it the stored rows, the stacks in
// the assets now, and the places; tested in test/industryProjectStock.test.ts.
import { ascend, chain, descend, filter, forEach, map, reduce, sortWith, sum, uniq } from 'ramda'
import { match, P } from 'ts-pattern'

// Who has a stack: the project's corporation, or a character of the owner.
export type Holder = { kind: 'corporation'; corporationId: number } | { kind: 'character'; registrationId: string }

// Where a stack is: the root place above it (a station, a structure or a
// system), its own flag, and the flag of the hangar it is in.
export type Place = {
  rootLocationId: number | null
  rootLocationType: string | null
  locationFlag: string | null
  divisionFlag: string | null
}

// One stored allocation: `quantity` units of the stack `itemId` are held for
// a need of a project. 'auto': the database gave delivered units a stack.
// 'manual': the owner allocated it. 'lost': the stack is gone and its units
// were not found again; the place is the last one, and the units do not count.
export type StockRow = Place & {
  id: string
  projectId: string
  typeId: number
  itemId: number
  holder: Holder
  quantity: number
  status: 'held' | 'lost'
  source: 'auto' | 'manual'
  seenAt: string
}

// A stack in the assets now, with the units that the owner's projects hold
// of it.
export type Stack = Place & {
  itemId: number
  typeId: number
  holder: Holder
  quantity: number
  allocated: number
}

// ── Counts ──────────────────────────────────────────────────────────────────

const isHeld = (row: StockRow): boolean => row.status === 'held'

const addTo = (acc: Record<number, number>, typeId: number, units: number): Record<number, number> => ({
  ...acc,
  [typeId]: (acc[typeId] ?? 0) + units,
})

// The units of stock allocated to each need: A of design section 6. A lost
// row does not count.
export const allocatedByType = (rows: readonly StockRow[]): Record<number, number> =>
  reduce((acc: Record<number, number>, r: StockRow) => addTo(acc, r.typeId, r.quantity), {}, filter(isHeld, [...rows]))

// In hand: H = max(D, A). A delivery counts at once, before an asset pull
// sees the items; stock that came another way counts when it is allocated.
export const inHand = (delivered: number, allocated: number): number => Math.max(delivered, allocated)

// H for every type that has a delivery or an allocation.
export const inHandByType = (
  delivered: Readonly<Record<number, number>>,
  allocated: Readonly<Record<number, number>>
): Record<number, number> =>
  Object.fromEntries(
    map(
      (typeId): [number, number] => [typeId, inHand(delivered[typeId] ?? 0, allocated[typeId] ?? 0)],
      uniq(map(Number, [...Object.keys(delivered), ...Object.keys(allocated)]))
    )
  )

// The same for many projects: project id → type id → H.
export const inHandByProject = (
  delivered: Readonly<Record<string, Record<number, number>>>,
  rows: readonly StockRow[]
): Record<string, Record<number, number>> =>
  Object.fromEntries(
    map(
      (projectId): [string, Record<number, number>] => [
        projectId,
        inHandByType(
          delivered[projectId] ?? {},
          allocatedByType(filter((r: StockRow) => r.projectId === projectId, [...rows]))
        ),
      ],
      uniq([...Object.keys(delivered), ...map((r) => r.projectId, rows)])
    )
  )

// ── Places ──────────────────────────────────────────────────────────────────

const flagText = (flag: string): string =>
  match(flag)
    .with(P.string.regex(/^CorpSAG[1-7]$/), (f) => `office › hangar ${f.slice(-1)}`)
    .with('CorpDeliveries', () => 'deliveries')
    .with('Hangar', () => 'hangar')
    .otherwise((f) => f)

// The part of a place inside its station or structure: "office › hangar 3",
// "deliveries", "hangar", and "› container" for a stack that is in a
// container there.
export const hangarText = (place: Pick<Place, 'divisionFlag' | 'locationFlag'>): string => {
  if (place.divisionFlag == null) return place.locationFlag == null ? 'place not known' : flagText(place.locationFlag)
  const hangar = flagText(place.divisionFlag)
  return place.locationFlag === place.divisionFlag ? hangar : `${hangar} › container`
}

// "C-J6MT - Sotiyo › office › hangar 3". `rootName` is the name of the
// station, structure or system, or null when the place is not known.
export const placeText = (rootName: string | null, place: Pick<Place, 'divisionFlag' | 'locationFlag'>): string =>
  rootName == null ? hangarText(place) : `${rootName} › ${hangarText(place)}`

// ── Jumps ───────────────────────────────────────────────────────────────────

// The count of gate jumps from the nearest of `starts` to every system that
// can be reached: a breadth-first walk of the stargate graph.
export const jumpsFrom = (
  graph: ReadonlyMap<number, readonly number[]>,
  starts: readonly number[]
): Map<number, number> => {
  const walk = (frontier: readonly number[], depth: number, seen: Map<number, number>): Map<number, number> => {
    if (frontier.length === 0) return seen
    const next = uniq(chain((system: number) => filter((n) => !seen.has(n), [...(graph.get(system) ?? [])]), frontier))
    forEach((system: number) => seen.set(system, depth + 1), next)
    return walk(next, depth + 1, seen)
  }
  const first = uniq([...starts])
  return walk(first, 0, new Map(map((system): [number, number] => [system, 0], first)))
}

// ── The panel ───────────────────────────────────────────────────────────────

// Where a stack is, seen from the place where the build comes together.
export type Mark =
  // In a home system, or no home system is known.
  | { kind: 'here' }
  // In another system; `jumps` is null when no gate route is known.
  | { kind: 'elsewhere'; jumps: number | null }
  // The system of the place is not known.
  | { kind: 'unknown' }

// One allocated stack of this project.
export type StackLine = { row: StockRow; systemId: number | null; mark: Mark }

// A stack with free units.
export type FreeLine = { stack: Stack; free: number; systemId: number | null; mark: Mark }

// Units that another project of the owner holds.
export type OtherLine = { row: StockRow; projectName: string }

export type NeedStock = {
  typeId: number
  need: number
  // D: what the linked freelance jobs took in.
  delivered: number
  // A: the units of stock that the project holds (lost rows not counted).
  allocated: number
  // H = max(D, A).
  inHand: number
  // Delivered units with no stack: D less the units of the automatic rows.
  notFound: number
  // Units of rows whose stack is gone.
  lost: number
  lines: StackLine[]
  free: FreeLine[]
  others: OtherLine[]
}

export type StockInput = {
  projectId: string
  needs: ReadonlyArray<{ typeId: number; quantity: number }>
  // D by type.
  delivered: Readonly<Record<number, number>>
  // Every stock row of the owner's projects.
  rows: readonly StockRow[]
  // The stacks of the bill's types that the corporation and the owner's
  // characters have now.
  stacks: readonly Stack[]
  // Root place id → system id, where it is known.
  systemOf: Readonly<Record<number, number>>
  // The systems of the delivery offices of the project's freelance jobs.
  officeSystems: readonly number[]
  // The gate jumps from the home systems (jumpsFrom), or an empty map.
  jumps: ReadonlyMap<number, number>
  // Names of the owner's projects.
  projectNames: Readonly<Record<string, string>>
}

const systemIdOf = (place: Place, systemOf: Readonly<Record<number, number>>): number | null =>
  place.rootLocationId == null
    ? null
    : place.rootLocationType === 'solar_system'
      ? place.rootLocationId
      : (systemOf[place.rootLocationId] ?? null)

// The systems where the build comes together: the delivery offices of the
// project's jobs, or, with none, the system that holds the most of its stock.
export const homeSystems = (
  officeSystems: readonly number[],
  rows: readonly StockRow[],
  systemOf: Readonly<Record<number, number>>
): number[] => {
  if (officeSystems.length > 0) return uniq([...officeSystems])
  const bySystem = reduce(
    (acc: Record<number, number>, r: StockRow) => {
      const system = systemIdOf(r, systemOf)
      return system == null ? acc : addTo(acc, system, r.quantity)
    },
    {},
    filter(isHeld, [...rows])
  )
  const [main] = sortWith<[string, number]>([descend(([, units]) => units), ascend(([system]) => Number(system))])(
    Object.entries(bySystem)
  )
  return main ? [Number(main[0])] : []
}

const markOf = (systemId: number | null, home: readonly number[], jumps: ReadonlyMap<number, number>): Mark => {
  if (home.length === 0) return { kind: 'here' }
  if (systemId == null) return { kind: 'unknown' }
  return home.includes(systemId) ? { kind: 'here' } : { kind: 'elsewhere', jumps: jumps.get(systemId) ?? null }
}

// Held rows before lost ones, the home systems first, then the larger stack.
const inLineOrder = sortWith<StackLine>([
  ascend((l) => Number(l.row.status !== 'held')),
  ascend((l) => Number(l.mark.kind !== 'here')),
  descend((l) => l.row.quantity),
  ascend((l) => l.row.itemId),
])

const inFreeOrder = sortWith<FreeLine>([
  ascend((l) => Number(l.mark.kind !== 'here')),
  descend((l) => l.free),
  ascend((l) => l.stack.itemId),
])

const sumOf = <T>(units: (item: T) => number, items: readonly T[]): number => sum(map(units, items))

// The stock panel of one project: one entry for each need, in the order of
// the bill.
export const stockPanel = (input: StockInput): NeedStock[] => {
  const mine = filter((r: StockRow) => r.projectId === input.projectId, [...input.rows])
  const home = homeSystems(input.officeSystems, mine, input.systemOf)
  return map(({ typeId, quantity }): NeedStock => {
    const rows = filter((r: StockRow) => r.typeId === typeId, mine)
    const held = filter(isHeld, rows)
    const delivered = input.delivered[typeId] ?? 0
    const allocated = sumOf((r) => r.quantity, held)
    const automatic = sumOf(
      (r: StockRow) => r.quantity,
      filter((r: StockRow) => r.source === 'auto', held)
    )
    return {
      typeId,
      need: quantity,
      delivered,
      allocated,
      inHand: inHand(delivered, allocated),
      notFound: Math.max(0, Math.min(delivered, quantity) - automatic),
      lost: sumOf(
        (r: StockRow) => r.quantity,
        filter((r: StockRow) => !isHeld(r), rows)
      ),
      lines: inLineOrder(
        map((row): StackLine => {
          const systemId = systemIdOf(row, input.systemOf)
          return { row, systemId, mark: isHeld(row) ? markOf(systemId, home, input.jumps) : { kind: 'here' } }
        }, rows)
      ),
      free: inFreeOrder(
        chain((stack: Stack): FreeLine[] => {
          const free = stack.quantity - stack.allocated
          const systemId = systemIdOf(stack, input.systemOf)
          return stack.typeId === typeId && free > 0
            ? [{ stack, free, systemId, mark: markOf(systemId, home, input.jumps) }]
            : []
        }, input.stacks)
      ),
      others: map(
        (row: StockRow): OtherLine => ({ row, projectName: input.projectNames[row.projectId] ?? 'another project' }),
        filter((r: StockRow) => r.typeId === typeId && r.projectId !== input.projectId && isHeld(r), [...input.rows])
      ),
    }
  }, input.needs)
}

// ── The summary line ────────────────────────────────────────────────────────

export type StockSummary = {
  // Units that the project holds, and the count of their stacks.
  allocated: number
  stacks: number
  // The places with the most units, largest first: root place id → units.
  places: Array<{ rootLocationId: number; units: number }>
  // Held units in a system that is not a home system.
  elsewhere: number
  lost: number
  notFound: number
  // Free units of the bill's types.
  free: number
}

const MAIN_PLACES = 3

export const stockSummary = (needs: readonly NeedStock[]): StockSummary => {
  const held = filter(
    (l: StackLine) => l.row.status === 'held',
    chain((n: NeedStock) => n.lines, [...needs])
  )
  const byPlace = reduce(
    (acc: Record<number, number>, l: StackLine) =>
      l.row.rootLocationId == null ? acc : addTo(acc, l.row.rootLocationId, l.row.quantity),
    {},
    held
  )
  return {
    allocated: sumOf((l) => l.row.quantity, held),
    stacks: uniq(map((l) => l.row.itemId, held)).length,
    places: sortWith<{ rootLocationId: number; units: number }>([
      descend((p) => p.units),
      ascend((p) => p.rootLocationId),
    ])(map(([id, units]) => ({ rootLocationId: Number(id), units }), Object.entries(byPlace))).slice(0, MAIN_PLACES),
    elsewhere: sumOf(
      (l: StackLine) => l.row.quantity,
      filter((l: StackLine) => l.mark.kind === 'elsewhere', held)
    ),
    lost: sumOf((n) => n.lost, needs),
    notFound: sumOf((n) => n.notFound, needs),
    free: sumOf((n) => sumOf((f) => f.free, n.free), needs),
  }
}

// "3 jumps", "1 jump", or "no gate route".
export const jumpsText = (jumps: number | null): string =>
  jumps == null ? 'no gate route' : jumps === 1 ? '1 jump' : `${jumps} jumps`

// ── The allocate form ───────────────────────────────────────────────────────

// The quantity field of the allocate button: empty is every free unit of the
// stack (null), else a whole number of 1 or more. undefined: not a quantity.
export const parseQuantity = (raw: unknown): number | null | undefined => {
  const text = String(raw ?? '').replace(/[,\s]/g, '')
  if (text === '') return null
  return /^\d{1,12}$/.test(text) && Number(text) > 0 ? Number(text) : undefined
}
