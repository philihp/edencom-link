// MCP tool for freight quotes against the two shipping services: HiveLift
// Logistics (https://hivelift.online) and KumGo (https://kumgo.space). Like
// the appraisal tools this is one of the few tools that leaves the deployment
// (openWorldHint: true): quotes are computed by the shipper, and the request
// carries only route, volume, collateral, and the rush flag — nothing from
// the caller's account. With no shipper named, both are asked and each that
// runs the lane answers, so one shipper being down never hides the other. A cargo manifest (when
// no collateral figure is given) additionally goes to innomin.at for
// valuation, item names and quantities only, same as appraise_items. It reads
// no DB at all, but still only runs for authenticated MCP callers
// (withMcpAuth fronts the whole server).
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { fetchHiveliftRoutes, requestHiveliftQuote } from '@/hivelift'
import { appraise, type Market } from '@/innominate'
import { fetchShippingRoutes, requestShippingQuote } from '@/kumgo'

import { resolveManifest, textResult } from './lib'
import {
  basisMarket,
  basisValue,
  COLLATERAL_BASES,
  DEFAULT_COLLATERAL_BASIS,
  describeHiveliftRoute,
  describeRoute,
  describeTier,
  hiveliftRefusal,
  maxQuotableVolumeM3,
  resolveHiveliftRoute,
  resolveShippingRoute,
  SHIPPER_NAMES,
  SHIPPERS,
  shippersToAsk,
  tierForVolume,
  type CollateralBasis,
  type Shipper,
} from './shippingQuery'

// The appraisal-backed collateral (and volume) for a manifest, or a message
// explaining why the cargo couldn't be valued. Collateral protects the whole
// load, so any unpriced line refuses the appraisal rather than silently
// under-collateralizing what did price.
type ManifestValuation =
  | {
      ok: true
      collateralIsk: number
      volumeM3: number
      echo: Record<string, unknown>
      notes: string[]
    }
  | { ok: false; message: string }

const valueManifest = async (
  items: Array<{ item: string; quantity?: number }>,
  basis: CollateralBasis
): Promise<ManifestValuation> => {
  const { lines, notes } = await resolveManifest(items)
  // save: false — the valuation must stay stateless on innomin.at's side;
  // no appraisal record is minted for a shipping quote.
  const result = await appraise(lines, basisMarket(basis) as Market, false)
  if (!result.ok) {
    if (result.kind === 'unconfigured')
      return { ok: false, message: "Appraisals aren't configured on this deployment (missing INNOMINATE_API_KEY)." }
    if (result.kind === 'rate_limited')
      return {
        ok: false,
        message: `The appraisal service is rate limited.${
          result.retryAfterSeconds != null ? ` Try again in ${result.retryAfterSeconds}s.` : ''
        }`,
      }
    return { ok: false, message: result.message }
  }

  const { appraisal } = result
  const unpriced = appraisal.items.filter((i) => i.error != null)
  if (unpriced.length > 0) {
    const detail = unpriced
      .map((i) => `"${i.name}"${i.possibleMatches.length ? ` (did you mean: ${i.possibleMatches.join(', ')}?)` : ''}`)
      .join('; ')
    return {
      ok: false,
      message: `Couldn't appraise the whole cargo, so no collateral was derived — unpriced: ${detail}. Fix the item names, or pass collateral_isk explicitly.`,
    }
  }

  return {
    ok: true,
    collateralIsk: basisValue(basis, appraisal),
    volumeM3: appraisal.totalVol,
    echo: {
      collateral_basis: basis,
      appraised_market: appraisal.market,
      appraised_sell: appraisal.totalSellValue,
      appraised_buy: appraisal.totalBuyValue,
      appraised_split: appraisal.priceSplit,
      appraised_volume_m3: appraisal.totalVol,
      appraisal_source: 'innomin.at',
      ...(appraisal.cached && { appraisal_cached: true }),
    },
    notes,
  }
}

// ── Shippers ──────────────────────────────────────────────────────────────
//
// Each shipper answers the same three questions — its menu, whether it runs
// the lane asked about, and what a load costs on it — so the tool can ask
// either or both without knowing how one prices.

type LaneAsk = { routeId?: number; origin?: string; destination?: string }
type Load = { volumeM3: number; collateralIsk: number; rush: boolean }

type Refused = { ok: false; message: string }
type Quoted = { ok: true; quote: Record<string, unknown> }
type Lane = { ok: true; route: string; quote: (load: Load) => Promise<Quoted | Refused> }

type ShipperDesk = {
  menu: () => Promise<Record<string, unknown>>
  find: (ask: LaneAsk) => Promise<Lane | Refused>
}

const m3 = (n: number): string => n.toLocaleString('en-US')

const kumgoDesk: ShipperDesk = {
  menu: async () => {
    const listing = await fetchShippingRoutes()
    if (!listing.ok) return { error: listing.message }
    const { routes, settings } = listing
    return {
      routes: routes.map((route) => describeRoute(route, settings.tiers)),
      // Rates are per load-size tier, so the tier ceilings are the thing a
      // caller needs to know before asking: a load past the largest one a
      // route enables has no standard rate and the quote is refused.
      load_size_tiers: settings.tiers.map((tier) => ({ name: tier.name, max_volume_m3: tier.maxVolumeM3 })),
    }
  },
  find: async (ask) => {
    const listing = await fetchShippingRoutes()
    if (!listing.ok) return listing
    const { routes, settings } = listing
    const match = resolveShippingRoute(routes, { ...ask, classes: settings.tiers })
    if (!match.ok) return match
    return {
      ok: true,
      route: describeRoute(match.route, settings.tiers),
      quote: async ({ volumeM3, collateralIsk, rush }) => {
        // Refused upstream anyway, but saying which ceiling was passed (and
        // by how much) is more useful than relaying "no standard rate for
        // this load size".
        const cap = maxQuotableVolumeM3(match.route, settings.tiers)
        if (cap != null && volumeM3 > cap) {
          return {
            ok: false,
            message: `${m3(volumeM3)} m³ is past the largest load ${match.route.originName} → ${
              match.route.destinationName
            } has a standard rate for (${m3(cap)} m³). Split the shipment, or ask KumGo for a manual quote.`,
          }
        }
        const result = await requestShippingQuote(match.route.id, volumeM3, collateralIsk, rush)
        if (!result.ok) return result
        const { quote, route } = result
        const tier = tierForVolume(match.route, settings.tiers, volumeM3)
        return {
          ok: true,
          quote: {
            route: describeRoute(route, settings.tiers),
            ...(tier != null && {
              load_size_tier: settings.tiers.find((t) => t.id === tier.tierId)?.name ?? String(tier.tierId),
              tier_rate: describeTier(tier),
            }),
            ...(route.destinationFullName != null && { deliver_to: route.destinationFullName }),
            freight_isk: quote.freightIsk,
            ...(quote.rushFeeIsk > 0 && { rush_fee_isk: quote.rushFeeIsk }),
            total_isk: quote.totalIsk,
            contract_reward_isk: quote.rewardIsk,
            ...(quote.collateralCapExceeded && { collateral_cap_exceeded: true }),
            source: 'kumgo.space',
          },
        }
      },
    }
  },
}

const hiveliftDesk: ShipperDesk = {
  menu: async () => {
    const listing = await fetchHiveliftRoutes()
    return listing.ok ? { routes: listing.routes.map(describeHiveliftRoute) } : { error: listing.message }
  },
  find: async (ask) => {
    const listing = await fetchHiveliftRoutes()
    if (!listing.ok) return listing
    const match = resolveHiveliftRoute(listing.routes, ask)
    if (!match.ok) return match
    const { route } = match
    return {
      ok: true,
      route: describeHiveliftRoute(route),
      quote: async ({ volumeM3, collateralIsk, rush }) => {
        const refusal = hiveliftRefusal(route, volumeM3, collateralIsk)
        if (refusal != null) return { ok: false, message: refusal }
        const result = await requestHiveliftQuote(route.id, volumeM3, collateralIsk, rush)
        if (!result.ok) return result
        const { quote } = result
        return {
          ok: true,
          quote: {
            route: describeHiveliftRoute(route),
            deliver_to: route.destinationName,
            // The reward is the higher of these two, never below the
            // service's minimum; the rush fee is added on top.
            freight_isk: quote.baseIsk,
            ...(quote.collateralSurchargeIsk > 0 && { collateral_fee_isk: quote.collateralSurchargeIsk }),
            ...(quote.minimumRewardApplied && { minimum_reward_applied: true }),
            ...(quote.rushFeeIsk > 0 && { rush_fee_isk: quote.rushFeeIsk }),
            total_isk: quote.totalIsk,
            contract_reward_isk: quote.totalIsk,
            contract_to: SHIPPER_NAMES.hivelift,
            ...(route.closesAt != null && { route_closes_at: route.closesAt }),
            source: 'hivelift.online',
          },
        }
      },
    }
  },
}

const DESKS: Record<Shipper, ShipperDesk> = { hivelift: hiveliftDesk, kumgo: kumgoDesk }

const keyed = <T>(shippers: readonly Shipper[], values: T[]): Array<{ shipper: Shipper; value: T }> =>
  shippers.map((shipper, i) => ({ shipper, value: values[i] }))

export const registerShippingTools = (server: McpServer): void => {
  server.registerTool(
    'shipping_quote',
    {
      title: 'Shipping quote',
      description:
        'Quote the freight cost of hauling cargo on one of the alliance shipping lanes — e.g. Jita to C-J6MT — from the two shippers: HiveLift Logistics (hivelift.online) and KumGo (kumgo.space). Answers "what would it cost to ship 350k m³ with 20b collateral to C-J6" or "what would shipping 100 Rifters to C-J6 cost". Name the origin and destination systems (matched fuzzily against the active routes); call with neither to list each shipper\'s routes and rates. With no shipper named, each shipper that runs the lane gives a quote, so compare them; a shipper that does not answer or does not run the lane is listed under not_quoted. A quote is a price, not a promise that the shipper is hauling now. Either pass volume_m3 and collateral_isk directly, or pass the cargo as items — the load is then appraised (innomin.at) and its Jita sell value (or another collateral_basis) becomes the collateral, with the appraised volume filling in volume_m3 if omitted. Rush service costs a large flat fee — leave it off unless the user explicitly wants a rush order. Before you plan a purchase or a haul with this tool, read get_skill: it has procedures (for example "Buying gas for C-J6MT", where compressed gas decompresses at 95%) that general EVE knowledge gets wrong.',
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        shipper: z
          .enum(SHIPPERS)
          .optional()
          .describe('Ask only this shipper (default: both, each answering where it runs the lane)'),
        origin: z.string().optional().describe('Origin system, e.g. "Jita" (substring match against the route list)'),
        destination: z.string().optional().describe('Destination system, e.g. "C-J6"'),
        route_id: z
          .number()
          .int()
          .optional()
          .describe('Exact route id of the named shipper, instead of origin/destination names (needs shipper)'),
        volume_m3: z
          .number()
          .positive()
          .optional()
          .describe('Cargo volume in m³ (omit to derive it from the appraised items)'),
        collateral_isk: z
          .number()
          .min(0)
          .optional()
          .describe(
            'Collateral in ISK — the cargo value covered if the hauler loses it. Omit to derive it by appraising items (or 0 with neither).'
          ),
        items: z
          .array(
            z.object({
              item: z
                .string()
                .min(1)
                .describe('Item name, e.g. "Tritanium", "Rifter" (matched fuzzily against EVE types)'),
              quantity: z.number().int().min(1).optional().describe('How many (default 1)'),
            })
          )
          .min(1)
          .max(100)
          .optional()
          .describe(
            'The cargo manifest, appraised to derive collateral (and volume) when those are not given explicitly'
          ),
        collateral_basis: z
          .enum(COLLATERAL_BASES)
          .optional()
          .describe(
            'Which appraised price collateralizes the items (default jita_sell). jita_* prices in Jita, cj6mt_* in the C-J6MT player market; *_split is the buy/sell midpoint.'
          ),
        rush: z
          .boolean()
          .optional()
          .describe('Priority rush service, for a hefty flat fee (default false — most orders should not rush)'),
      }),
    },
    async ({ shipper, origin, destination, route_id, volume_m3, collateral_isk, items, collateral_basis, rush }) => {
      const asked = shippersToAsk(shipper, route_id)
      if (!asked.ok) return textResult(asked.message)
      const { shippers } = asked

      // Nothing asked about at all → the caller wants the menu.
      if (route_id == null && !origin?.trim() && !destination?.trim() && volume_m3 == null && !items?.length) {
        const menus = await Promise.all(shippers.map((s) => DESKS[s].menu()))
        return textResult({
          shippers: Object.fromEntries(
            keyed(shippers, menus).map(({ shipper: s, value }) => [s, { name: SHIPPER_NAMES[s], ...value }])
          ),
          note: 'Call again with origin, destination, and either volume_m3 + collateral_isk or an items manifest for a quote.',
        })
      }

      const found = keyed(
        shippers,
        await Promise.all(shippers.map((s) => DESKS[s].find({ routeId: route_id, origin, destination })))
      )
      const lanes = found.flatMap(({ shipper: s, value }) => (value.ok ? [{ shipper: s, lane: value }] : []))
      const noLane = found.flatMap(({ shipper: s, value }) => (value.ok ? [] : [{ shipper: s, reason: value.message }]))
      // No shipper runs it (or answers): say why for each, and value nothing.
      if (lanes.length === 0) {
        return textResult(noLane.map(({ shipper: s, reason }) => `${SHIPPER_NAMES[s]}: ${reason}`).join('\n\n'))
      }

      // Explicit figures always win; the appraisal only fills the gaps. So a
      // manifest with an explicit collateral_isk still lends its volume, and
      // an explicit volume_m3 (say, repackaged ships) overrides the appraised
      // one while the value still collateralizes.
      let collateral = collateral_isk
      let volume = volume_m3
      let appraised: Record<string, unknown> | undefined
      let notes: string[] = []
      if ((collateral == null || volume == null) && items?.length) {
        const valuation = await valueManifest(items, collateral_basis ?? DEFAULT_COLLATERAL_BASIS)
        if (!valuation.ok) return textResult(valuation.message)
        collateral = collateral ?? valuation.collateralIsk
        volume = volume ?? valuation.volumeM3
        appraised = valuation.echo
        notes = valuation.notes
      }

      if (volume == null || volume <= 0) {
        return textResult(
          `Matched ${lanes
            .map(({ shipper: s, lane }) => `${SHIPPER_NAMES[s]} ${lane.route}`)
            .join('; ')} — pass volume_m3, or an items manifest to derive volume and collateral, for a quote.`
        )
      }

      const load: Load = { volumeM3: volume, collateralIsk: collateral ?? 0, rush: rush ?? false }
      const answers = await Promise.all(lanes.map(({ lane }) => lane.quote(load)))
      const quotes = lanes.flatMap(({ shipper: s }, i) => {
        const answer = answers[i]
        return answer.ok ? [{ shipper: s, shipper_name: SHIPPER_NAMES[s], ...answer.quote }] : []
      })
      const notQuoted = [
        ...lanes.flatMap(({ shipper: s }, i) => {
          const answer = answers[i]
          return answer.ok ? [] : [{ shipper: s, reason: answer.message }]
        }),
        ...noLane,
      ]

      return textResult({
        volume_m3: load.volumeM3,
        collateral_isk: load.collateralIsk,
        ...(appraised != null && appraised),
        rush: load.rush,
        quotes,
        ...(notQuoted.length > 0 && { not_quoted: notQuoted }),
        ...(notes.length && { notes }),
        ...(quotes.length > 0 && {
          note: 'For the shipper you choose, set the courier contract reward to its contract_reward_isk and the collateral to collateral_isk. HiveLift: contract to "HiveLift Logistics", expiration 1 week, 7 days to complete, no containers in the contract. Each quote was computed live by its source.',
        }),
      })
    }
  )
}
