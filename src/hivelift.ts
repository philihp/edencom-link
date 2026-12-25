// The single module in the repo that talks to HiveLift Logistics
// (https://hivelift.online) — the second freight service behind the
// shipping_quote MCP tool, beside src/kumgo.ts. The same narrow exception to
// the "UI/MCP read the DB, never call a third-party" rule: freight rates are
// not in our DB, so the tool asks the service at request time. These are the
// two public, unauthenticated endpoints the service's own price calculator
// calls. Nothing is persisted, and nothing about the caller's account is
// sent — only route id, volume, collateral and the rush flag. No discount
// code is ever sent. The quote is arithmetic on its side and the API
// publishes no rate limit, so there is no queue/throttle.
//
// Unlike KumGo, a route has ONE rate (per m³, or a flat price) and its own
// volume ceiling; there are no load-size tiers. The reward is the higher of
// the freight and the collateral surcharge, never below a minimum, and the
// rush fee is added on top — the quote endpoint does that arithmetic, and this
// module only relays its figures.
import { is, map, pipe, propOr } from 'ramda'

export type HiveliftRoute = {
  id: number
  // The full station/structure names, e.g. "C-J6MT - 1st Taj Mahgoon".
  originName: string
  destinationName: string
  originSystemId: number | null
  destinationSystemId: number | null
  // Null means the route states no ceiling.
  maxVolumeM3: number | null
  // A flat route bills fullLoadPriceIsk whatever the volume.
  isFlatRate: boolean
  pricePerM3Isk: number | null
  fullLoadPriceIsk: number | null
  collateralFeePercent: number
  // A closed route takes no contracts now; closesAt is when an open one stops.
  closed: boolean
  closesAt: string | null
}

export type HiveliftQuote = {
  // Volume × rate (or the flat price), before the collateral rule.
  baseIsk: number
  collateralSurchargeIsk: number
  rushFeeIsk: number
  // The contract reward: the rush fee is in it.
  totalIsk: number
  minimumRewardApplied: boolean
}

export type HiveliftRoutesResult = { ok: true; routes: HiveliftRoute[] } | { ok: false; message: string }

export type HiveliftQuoteResult = { ok: true; quote: HiveliftQuote } | { ok: false; message: string }

const BASE = 'https://hivelift.online'
// Identifies us with a way to reach us, as src/esi.js does.
const USER_AGENT = 'edencom-link (https://edencom.link)'
const TIMEOUT_MS = 10_000

type Raw = Record<string, unknown>

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// System ids arrive as strings ("30000142").
const idOf = (v: unknown): number | null => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : num(v))

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

export const mapHiveliftRoute = (r: Raw): HiveliftRoute => ({
  id: num(r.id) ?? 0,
  originName: text(r.startSystem),
  destinationName: text(r.endSystem),
  originSystemId: idOf(r.startSystemId),
  destinationSystemId: idOf(r.endSystemId),
  maxVolumeM3: num(r.maxVolumeM3),
  isFlatRate: r.isFlatRate === true,
  pricePerM3Isk: num(r.pricePerM3Isk),
  fullLoadPriceIsk: num(r.fullLoadPriceIsk),
  collateralFeePercent: num(r.collateralFeePercent) ?? 0,
  closed: r.closed === true,
  closesAt: typeof r.closesAt === 'string' ? r.closesAt : null,
})

// Null when the payload is not a quote (no total), so the caller refuses
// instead of telling a player to pay 0 ISK.
export const mapHiveliftQuote = (q: Raw): HiveliftQuote | null => {
  const totalIsk = num(q.totalIsk)
  return totalIsk == null
    ? null
    : {
        baseIsk: num(q.basePriceIsk) ?? 0,
        collateralSurchargeIsk: num(q.collateralSurchargeIsk) ?? 0,
        rushFeeIsk: num(q.rushBonusIsk) ?? 0,
        totalIsk,
        minimumRewardApplied: q.minimumRewardApplied === true,
      }
}

// Never throws — a network error, timeout, or surprise payload becomes a
// clean { ok: false } the caller can hand to the user verbatim.
const hiveliftFetch = async (
  path: string,
  init?: RequestInit
): Promise<{ ok: true; body: unknown } | { ok: false; message: string }> => {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, ...init?.headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null)
  if (response == null)
    return { ok: false, message: 'Could not reach the HiveLift shipping service (network error or timeout).' }
  const body: unknown = await response.json().catch(() => null)
  // The API reports a refused request as { error } with a 4xx; pass its own
  // wording through (e.g. "Maximum volume exceeded. Allowed is up to …").
  const error = propOr(null, 'error', is(Object, body) ? body : {})
  return response.ok
    ? { ok: true, body }
    : { ok: false, message: typeof error === 'string' ? error : `HiveLift returned ${response.status}.` }
}

const toRoutes: (rows: Raw[]) => HiveliftRoute[] = map(mapHiveliftRoute)

export const fetchHiveliftRoutes = async (): Promise<HiveliftRoutesResult> => {
  const result = await hiveliftFetch('/api/routes/public')
  if (!result.ok) return result
  return Array.isArray(result.body)
    ? { ok: true, routes: toRoutes(result.body) }
    : { ok: false, message: 'HiveLift returned an unexpected route listing.' }
}

const toQuoteResult = (quote: HiveliftQuote | null): HiveliftQuoteResult =>
  quote == null ? { ok: false, message: 'HiveLift returned an unexpected quote payload.' } : { ok: true, quote }

const readQuote: (body: unknown) => HiveliftQuoteResult = pipe(
  (body: unknown) => (is(Object, body) ? (body as Raw) : {}),
  mapHiveliftQuote,
  toQuoteResult
)

export const requestHiveliftQuote = async (
  routeId: number,
  volumeM3: number,
  collateralIsk: number,
  rush: boolean
): Promise<HiveliftQuoteResult> => {
  const result = await hiveliftFetch('/api/calculate', {
    method: 'POST',
    body: JSON.stringify({ routeId, volumeM3, collateralIsk, rush }),
  })
  return result.ok ? readQuote(result.body) : result
}
