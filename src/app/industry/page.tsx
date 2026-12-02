import { redirect } from 'next/navigation'
import { chain, concat, filter, forEach, map, splitEvery, uniq } from 'ramda'

import { getBlueprintsByTypeIDs, type Blueprint } from '@/sdeBlueprints'
import { getSdeTypes, getSdeTypesInCategories } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../account/lib/establishedUser'
import { fetchOwners } from '../owners'
import { fetchStationNames } from '../stationNames'
import { fetchDirectorships } from '../structure/directors'
import { fetchTypeNames } from '../typeNames'
import { IndustryView } from './industryView'
import { type IndustryJob, type JobFlow } from './flow'
import { jobLift, liftFamily, liftRate, materialQuantity, splitPrice } from './lift'
import { exportsFromVersions, piTierOf, type PiExport, type PiTax, type PiTier } from './pi'
import { tierOf, type Tier } from './tiers'
import { fetchAllRows } from '../pager'

// The whole job history, not just what is active: the lift-rate chart digs
// back to the oldest job on record, and a scoped moment lists the jobs that
// were running then. Both views keep every job they saw finish (a terminal
// row stays is_current — see the SCD-2 notes in CLAUDE.md), so the views are
// the history.
type JobRow = {
  job_id: number | string
  activity_id: number
  blueprint_id: number | string
  blueprint_type_id: number | string
  product_type_id: number | string | null
  runs: number
  cost: number | string | null
  status: string
  start_date: string
  end_date: string
  station_id: number | string | null
  facility_id: number | string | null
  registration_id?: string
  corporation_id?: number | string
}

const JOB_COLUMNS =
  'job_id, activity_id, blueprint_id, blueprint_type_id, product_type_id, runs, cost, status, start_date, end_date, station_id, facility_id'

const RPC_BATCH = 500
// market_price_at() probes per call, and calls in flight at once. A call of
// 1,000 probes answers in about a second; 8s is the timeout.
const PRICE_PROBES_PER_CALL = 1000
const PRICE_CALLS_AT_ONCE = 4
// Blueprint rows come back one per *version*, so a batch of items has to leave
// room under max_rows for a few versions each.
const BLUEPRINT_BATCH = 200

// The market every lift is priced in. 'jita' is one of the two markets the
// hourly market-prices capture tracks (TRACKED_MARKETS in src/gnfMarket.js).
const MARKET = 'jita'

const HOUR = 3_600_000

type PriceAt = {
  type_id: number | string
  as_of: string
  buy_max: number | string | null
  sell_min: number | string | null
  exact: boolean
}

type BlueprintVersion = { item_id: number | string; material_efficiency: number | null; valid_until: string }

// A probe's moment: the install hour. Prices are captured hourly, so finer
// than that buys nothing, and rounding lets jobs installed in the same hour
// share one answer.
const probeMoment = (startIso: string): string => new Date(Math.floor(Date.parse(startIso) / HOUR) * HOUR).toISOString()

const probeKey = (typeId: number, asOf: string) => `${typeId}@${asOf}`

const DAY = 86_400_000
// How far back PI is read: the longest window, plus a week of earlier pulls
// to read the customs rate from.
const PI_WINDOW = 90 * DAY
const PI_MARGIN = 7 * DAY
// SDE categories of the PI types (pi.ts).
const PI_CATEGORIES = [42, 43]

type PocoRow = {
  item_id: number | string
  registration_id: string
  type_id: number | string
  quantity: number | string | null
  location_id: number | string | null
  valid_from: string
}
type TaxRow = { registration_id: string; date: string; amount: number | string | null; ref_type: string }

// PI exported through our customs offices, and the planetary taxes paid
// (docs/industry-flow/design.md section 3.2a). A customs office is a root
// place of type 'item' that is neither an Upwell structure nor one of our own
// items (a container), holding PI.
const fetchPlanetary = async (
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownRegistrationIds: ReadonlySet<string>,
  now: number
): Promise<{ exports: PiExport[]; taxes: PiTax[]; tiers: Record<number, PiTier> }> => {
  const types = await getSdeTypesInCategories(PI_CATEGORIES)
  const tiers: Record<number, PiTier> = Object.fromEntries(
    chain((t) => {
      const tier = piTierOf({ categoryID: t.categoryID, groupName: t.groupName })
      return tier == null ? [] : [[t.typeID, tier] as const]
    }, types)
  )
  const typeIds = map(Number, Object.keys(tiers))
  if (typeIds.length === 0) return { exports: [], taxes: [], tiers }
  const from = new Date(now - PI_WINDOW - PI_MARGIN).toISOString()

  const [versions, taxRows] = await Promise.all([
    fetchAllRows<PocoRow>(
      (lo, hi, count) =>
        supabase
          .from('character_asset_over_time')
          .select('item_id, registration_id, type_id, quantity, location_id, valid_from', { count })
          .in('type_id', typeIds)
          .eq('location_type', 'item')
          // Every version alive since `from`: a closed row's valid_until is
          // when the next version replaced it, so the version before a
          // growth comes back too and the growth is not read as the whole
          // stack.
          .or(`is_current.eq.true,valid_until.gte.${from}`)
          .order('item_id', { ascending: true })
          .order('valid_from', { ascending: true })
          .range(lo, hi)
          .returns<PocoRow[]>(),
      (r) => `${r.item_id}@${r.valid_from}`
    ),
    fetchAllRows<TaxRow>(
      (lo, hi, count) =>
        supabase
          .from('character_wallet_journal')
          .select('registration_id, date, amount, ref_type', { count })
          .in('ref_type', ['planetary_export_tax', 'planetary_import_tax'])
          .gte('date', from)
          .order('date', { ascending: true })
          .range(lo, hi),
      (r) => `${r.registration_id}@${r.date}@${r.amount}@${r.ref_type}`
    ),
  ])

  const own = filter((v: PocoRow) => ownRegistrationIds.has(String(v.registration_id)), versions)
  const placeIds = uniq(chain((v: PocoRow) => (v.location_id == null ? [] : [Number(v.location_id)]), own))
  // Places that are not customs offices: structures, and our own containers.
  const notOffices = await Promise.all(
    chain(
      (batch: number[]) => [
        supabase.from('corp_structure').select('structure_id').in('structure_id', batch),
        supabase.from('universe_structure').select('structure_id').in('structure_id', batch),
        supabase
          .from('character_asset_over_time')
          .select('structure_id:item_id')
          .in('item_id', batch)
          .limit(batch.length),
      ],
      splitEvery(RPC_BATCH, placeIds)
    )
  )
  const excluded = new Set(
    chain(({ data }) => map((r: { structure_id: number | string }) => String(r.structure_id), data ?? []), notOffices)
  )
  const atOffices = filter((v: PocoRow) => v.location_id != null && !excluded.has(String(v.location_id)), own)

  const counted = now - PI_WINDOW - PI_MARGIN
  const exports = filter(
    (e: PiExport) => e.at >= counted,
    exportsFromVersions(
      map(
        (v: PocoRow) => ({
          itemId: String(v.item_id),
          registrationId: String(v.registration_id),
          typeId: Number(v.type_id),
          quantity: Number(v.quantity ?? 0),
          validFrom: Date.parse(v.valid_from),
        }),
        atOffices
      )
    )
  )
  const taxes = map(
    (t: TaxRow): PiTax => ({
      registrationId: String(t.registration_id),
      at: Date.parse(t.date),
      amount: Math.abs(Number(t.amount ?? 0)),
      kind: t.ref_type === 'planetary_import_tax' ? 'import' : 'export',
    }),
    filter((t: TaxRow) => ownRegistrationIds.has(String(t.registration_id)), taxRows)
  )
  return { exports, taxes, tiers }
}

const IndustryPage = async () => {
  const supabase = await createClient()

  const user = await establishedUser(supabase)
  if (!user) {
    redirect('/')
  }

  const fetchJobs = (table: 'character_industry_job' | 'corp_industry_job') =>
    // The first page carries a count, and the other pages then go out at
    // once (../pager.ts): a long history costs two round trips, not one per
    // thousand jobs.
    fetchAllRows<JobRow>(
      (from, to, count) =>
        supabase
          .from(table)
          .select(`${JOB_COLUMNS}, ${table === 'corp_industry_job' ? 'corporation_id' : 'registration_id'}`, { count })
          .order('job_id', { ascending: true })
          .range(from, to)
          // The typed query parser gives up past a dozen columns; the shape is
          // pinned explicitly instead.
          .returns<JobRow[]>(),
      (j) => String(j.job_id)
    )

  // Our hidden jobs, to draw the menu's state (industry_job_hidden shows only
  // the caller's own rows; docs/sharing-layer/16-industry-job-share.md).
  const fetchHidden = () =>
    fetchAllRows<{ job_id: number | string }>(
      (from, to, count) =>
        supabase
          .from('industry_job_hidden')
          .select('job_id', { count })
          .order('job_id', { ascending: true })
          .range(from, to),
      (h) => String(h.job_id)
    )

  const [characterJobs, corpJobs, owners, hidden, directorships] = await Promise.all([
    fetchJobs('character_industry_job'),
    fetchJobs('corp_industry_job'),
    fetchOwners(),
    fetchHidden(),
    // An altcorp: a corp whose assets a character of ours, still in it,
    // pulled. corp-assets needs the Director role (the same test as the
    // asset graphs).
    fetchDirectorships(supabase, 'corp-assets'),
  ])

  // This page is OUR jobs. The views also show the current jobs of everyone
  // building at a structure we hold an open job in (the tenant policies —
  // docs/sharing-layer/13-industry-job-share.md), so keep only the rows whose
  // owner is one of ours; the /structure tiles are where the others belong.
  const ownRegistrationIds = new Set(map((o) => o.id, owners.characters))
  const ownCorporationIds = new Set(map((o) => o.id, owners.corporations))
  const ownCharacterJobs = filter((j: JobRow) => ownRegistrationIds.has(String(j.registration_id)), characterJobs)
  const ownCorpJobs = filter((j: JobRow) => ownCorporationIds.has(String(j.corporation_id)), corpJobs)

  // Union both sources under a single owner id per job. A corp job installed
  // by one of our own characters shows up in both extracts under the same
  // job_id; the corp row wins so the owner names who the job belongs to.
  type OwnedJob = JobRow & { owner_id: string }
  const corpRows: OwnedJob[] = map((j: JobRow) => ({ ...j, owner_id: String(j.corporation_id) }), ownCorpJobs)
  const corpJobIds = new Set(map((j) => String(j.job_id), corpRows))
  const characterRows: OwnedJob[] = map(
    (j: JobRow) => ({ ...j, owner_id: String(j.registration_id) }),
    filter((j: JobRow) => !corpJobIds.has(String(j.job_id)), ownCharacterJobs)
  )
  const rows = concat(characterRows, corpRows)

  // ── Pricing ───────────────────────────────────────────────────────────────
  // Manufacturing and reaction jobs carry a bill (sde_blueprint_product) and a
  // product; both are priced at the install hour by market_price_at(). ME
  // comes from the blueprint item the job ran, looked up through the blueprint
  // history (a consumed copy has a closed row, never a current one).
  //
  // The reads from here on need only the jobs: the blueprint bills, the ME
  // history and the names. They go out together, and the price lookup starts
  // as soon as the bills arrive. They used to run as four stages, one after
  // the other.
  const measurable = filter((j: OwnedJob) => liftFamily(Number(j.activity_id)) !== 'research', rows)
  const blueprintsPromise = getBlueprintsByTypeIDs(map((j: OwnedJob) => Number(j.blueprint_type_id), measurable))

  const blueprintItemIds = uniq(
    map(
      (j: OwnedJob) => Number(j.blueprint_id),
      filter((j: OwnedJob) => liftFamily(Number(j.activity_id)) === 'manufacturing', measurable)
    )
  ).filter(Number.isFinite)
  const versionBatchesPromise = Promise.all(
    chain(
      (batch: number[]) => [
        supabase
          .from('character_blueprint_over_time')
          .select('item_id, material_efficiency, valid_until')
          .in('item_id', batch)
          .order('valid_until', { ascending: false }),
        supabase
          .from('corp_blueprint_over_time')
          .select('item_id, material_efficiency, valid_until')
          .in('item_id', batch)
          .order('valid_until', { ascending: false }),
      ],
      splitEvery(BLUEPRINT_BATCH, blueprintItemIds)
    )
  )

  // One probe per (type, install hour) across every measurable job's product
  // and bill; the Map de-duplicates jobs installed in the same hour.
  type Priced = { data: PriceAt[] | null; error: { message: string } | null }
  const pricedPromise = blueprintsPromise.then(async (blueprints): Promise<Priced> => {
    const probes = new Map<string, { type_id: number; as_of: string }>()
    forEach((j: OwnedJob) => {
      const bp: Blueprint | undefined = blueprints[Number(j.blueprint_type_id)]
      if (!bp) return
      const asOf = probeMoment(j.start_date)
      forEach(
        (typeId: number) => {
          probes.set(probeKey(typeId, asOf), { type_id: typeId, as_of: asOf })
        },
        [bp.productTypeID, ...map((m) => m.typeID, bp.materials)]
      )
    }, measurable)
    if (probes.size === 0) return { data: [], error: null }
    // In chunks, a few at a time. One call costs about a millisecond per
    // probe, so a long job history in one call (10,000 probes and more) ran
    // past the authenticated role's 8s statement_timeout, and every job
    // read as unpriced: the lift chart went flat at zero (2026-12-02).
    type Answer = { data: unknown; error: { message: string } | null }
    const waves = splitEvery(PRICE_CALLS_AT_ONCE, splitEvery(PRICE_PROBES_PER_CALL, [...probes.values()]))
    const answers = await waves.reduce(
      (acc: Promise<Answer[]>, wave) =>
        acc.then(async (sofar) => {
          const got = await Promise.all(
            map((chunk) => supabase.rpc('market_price_at', { market_id: MARKET, probes: chunk }), wave)
          )
          sofar.push(...(got as Answer[]))
          return sofar
        }),
      Promise.resolve([] as Answer[])
    )
    // A failed call loses its own chunk only; the rest still price.
    return {
      data: chain(({ data }) => (data ?? []) as PriceAt[], answers),
      error: answers.find(({ error }) => error != null)?.error ?? null,
    }
  })

  // ── Names ─────────────────────────────────────────────────────────────────
  // Products for the list and the hover card, blueprints for the research
  // jobs that have no product; stations the way the assets page resolves them
  // (our corp's structures win, then ESI-resolved player structures, then the
  // NPC station cache).
  const typeIds = uniq(
    concat(
      chain((j: OwnedJob) => (j.product_type_id != null ? [Number(j.product_type_id)] : []), rows),
      map((j: OwnedJob) => Number(j.blueprint_type_id), rows)
    )
  )
  // Every product and material a priced bill names, for the flow Sankey's
  // tiers and its hover card. They wait on the bills, so they run beside the
  // price lookup.
  const flowTypesPromise = blueprintsPromise.then(async (blueprints) => {
    const ids = uniq(
      chain((j: OwnedJob) => {
        const bp: Blueprint | undefined = blueprints[Number(j.blueprint_type_id)]
        return bp ? [bp.productTypeID, ...map((m) => m.typeID, bp.materials)] : []
      }, measurable)
    )
    const sde = await getSdeTypes(ids)
    return { sde, names: Object.fromEntries(map((t) => [t.typeID, t.name], Object.values(sde))) }
  })
  const stationIds = uniq(
    chain((j: OwnedJob) => {
      const id = j.station_id ?? j.facility_id
      return id != null ? [Number(id)] : []
    }, rows)
  ).filter(Number.isFinite)

  const [
    blueprints,
    versionBatches,
    priced,
    typeNames,
    { data: corpStructures },
    playerStructureBatches,
    npcStationNames,
    flowTypes,
    planetary,
  ] = await Promise.all([
    blueprintsPromise,
    versionBatchesPromise,
    pricedPromise,
    fetchTypeNames(typeIds),
    supabase.from('corp_structure').select('structure_id, name'),
    Promise.all(
      map(
        (batch: number[]) => supabase.from('universe_structure').select('structure_id, name').in('structure_id', batch),
        splitEvery(RPC_BATCH, stationIds)
      )
    ),
    fetchStationNames(stationIds),
    flowTypesPromise,
    fetchPlanetary(supabase, ownRegistrationIds, Date.now()),
  ])

  // Latest version per item wins (each batch arrived newest first); a
  // blueprint we never held reads as ME 0.
  const meOf = new Map<string, number>()
  forEach(
    (v: BlueprintVersion) => {
      const key = String(v.item_id)
      if (!meOf.has(key) && v.material_efficiency != null) meOf.set(key, Number(v.material_efficiency))
    },
    chain(({ data }) => (data ?? []) as BlueprintVersion[], versionBatches)
  )

  // A failed lookup is told apart from a bill the market cannot price: the
  // first is reported as such, the second as the unpriced count.
  const pricingFailed = priced.error != null
  if (priced.error) console.error(`[industry] market_price_at failed: ${priced.error.message}`)
  const priceAt = new Map<string, number | null>()
  forEach(
    (p: PriceAt) => {
      priceAt.set(
        probeKey(Number(p.type_id), new Date(p.as_of).toISOString()),
        splitPrice(p.buy_max == null ? null : Number(p.buy_max), p.sell_min == null ? null : Number(p.sell_min))
      )
    },
    (priced.data ?? []) as PriceAt[]
  )

  const jobs: IndustryJob[] = map((j: OwnedJob): IndustryJob => {
    const start = Date.parse(j.start_date)
    const end = Date.parse(j.end_date)
    const family = liftFamily(Number(j.activity_id))
    const bp = family === 'research' ? undefined : blueprints[Number(j.blueprint_type_id)]
    let lift: number | null = null
    let flow: JobFlow | null = null
    if (bp) {
      const asOf = probeMoment(j.start_date)
      const price = (typeId: number) => priceAt.get(probeKey(typeId, asOf)) ?? null
      const runs = Number(j.runs)
      const cost = j.cost == null ? null : Number(j.cost)
      const me = family === 'manufacturing' ? (meOf.get(String(j.blueprint_id)) ?? 0) : 0
      lift = jobLift({
        runs,
        cost,
        product: { quantity: bp.productQuantity, price: price(bp.productTypeID) },
        materials: map((m) => ({ quantity: m.quantity, price: price(m.typeID) }), bp.materials),
        me,
      })
      // The same lines, one by one, for the flow Sankey. A job whose lift is
      // null has an unpriced line, so it carries no flow either.
      if (lift != null) {
        const productUnits = runs * bp.productQuantity
        flow = {
          fee: cost ?? 0,
          inputs: map((m) => {
            const units = materialQuantity(m.quantity, runs, me)
            return [m.typeID, units, units * (price(m.typeID) ?? 0)] as const
          }, bp.materials),
          output: [bp.productTypeID, productUnits, productUnits * (price(bp.productTypeID) ?? 0)],
        }
      }
    }
    const stationId = j.station_id ?? j.facility_id
    return {
      id: String(j.job_id),
      ownerId: j.owner_id,
      family,
      activityId: Number(j.activity_id),
      productTypeId: j.product_type_id == null ? null : Number(j.product_type_id),
      blueprintTypeId: Number(j.blueprint_type_id),
      runs: Number(j.runs),
      status: j.status,
      start,
      end,
      stationId: stationId == null ? null : String(stationId),
      lift,
      rate: liftRate(lift, start, end),
      flow,
    }
  }, rows)

  type Named = { structure_id: number | string; name: string | null }
  const structureNames = Object.fromEntries(
    map(
      (s: Named) => [String(s.structure_id), s.name as string],
      filter(
        (s: Named) => s.name != null,
        concat(
          chain(({ data }) => (data ?? []) as Named[], playerStructureBatches),
          (corpStructures ?? []) as Named[]
        )
      )
    )
  )
  const stationNames: Record<string, string> = { ...npcStationNames, ...structureNames }

  const tiers: Record<number, Tier> = Object.fromEntries(
    map(
      (t) => [t.typeID, tierOf({ categoryID: t.categoryID, groupID: t.groupID, groupName: t.groupName })],
      Object.values(flowTypes.sde)
    )
  )

  const unpriced = filter((j: IndustryJob) => j.family !== 'research' && j.lift == null, jobs).length

  return (
    <IndustryView
      jobs={jobs}
      owners={owners}
      typeNames={{ ...flowTypes.names, ...typeNames }}
      tiers={tiers}
      planetary={planetary}
      stationNames={stationNames}
      initialNow={Date.now()}
      unpriced={unpriced}
      pricingFailed={pricingFailed}
      hiddenJobIds={map((h) => String(h.job_id), hidden)}
      altcorpIds={map((d) => String(d.corporationId), directorships)}
    />
  )
}
export default IndustryPage
