export const userAgent = 'philihp@gmail.com edencom-link discord:philihp'

const ESI_BASE = 'https://esi.evetech.net/latest'

// Every failing ESI response throws this rather than a bare Error, so callers
// can branch on the status and body instead of regexing a message. The message
// is byte-for-byte what the plain Error carried before, since it's what lands in
// heartbeat.error and the logs.
export class EsiError extends Error {
  constructor(label, status, statusText, body, errorLimit = {}) {
    super(`${label}: ${status} ${statusText} body=${body}`)
    this.name = 'EsiError'
    this.status = status
    this.body = body
    // ESI's error budget, as reported on the failing response itself: how many
    // errors are left in the current window and how many seconds until it
    // resets. Carried on the error so a caller issuing many requests can stand
    // down *before* CCP starts answering 420 (see shouldStandDown in
    // src/jobs/structureResolution.js). Null when the response omitted them.
    this.errorLimitRemain = errorLimit.remain ?? null
    this.errorLimitReset = errorLimit.reset ?? null
  }
}

// The error budget headers, as numbers. Absent or unparseable reads as null —
// "unknown", never "zero", so a missing header can't look like an exhausted
// budget and stop a job that was fine.
const errorLimitOf = (response) => {
  const num = (name) => {
    const value = Number(response.headers.get(name))
    return Number.isFinite(value) ? value : null
  }
  return { remain: num('x-esi-error-limit-remain'), reset: num('x-esi-error-limit-reset') }
}

const esiError = async (response, path, label) => {
  const text = await response.text().catch(() => '')
  return new EsiError(label ?? path, response.status, response.statusText, text.slice(0, 500), errorLimitOf(response))
}

// A 403 that means "this character isn't allowed to ask", not "something broke".
// The corp endpoints require an in-game role (director, accountant, station
// manager…) *on top of* the OAuth scope, and CCP answers a role-less character
// with 403 and a body naming the missing role. That is a permission fact about
// the pilot, not a failure of the extract — see forEachCorporation in
// src/jobs/lib.js, which turns it into a recorded no-op.
//
// Deliberately matched on the body rather than on the bare status: a 403 also
// covers an expired or revoked token, which *is* a failure and must keep
// surfacing as one.
export const isRoleDenial = (e) =>
  e instanceof EsiError && e.status === 403 && /role|not in (the |that )?corporation/i.test(e.body ?? '')

const esiFetch = async (path, { access_token, params = {}, method = 'GET', body, label } = {}) => {
  const search = new URLSearchParams({ ...(access_token ? { token: access_token } : {}), ...params })
  const headers = { 'User-Agent': userAgent }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    headers['Cache-Control'] = 'no-cache'
  }
  const response = await fetch(`${ESI_BASE}${path}?${search}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    throw await esiError(response, path, label)
  }
  return response
}

const esiJson = async (path, opts) => (await esiFetch(path, opts)).json()

const esiPaged = async (path, opts) => {
  const response = await esiFetch(path, opts)
  return [await response.json(), response.headers.get('x-pages')]
}

// A paged GET that also hands back the snapshot headers. ESI regenerates a
// cached listing all at once, so pages carrying different Last-Modified values
// were read across two snapshots, and Expires says when asking again can
// return anything new.
const esiPagedWithMeta = async (path, opts) => {
  const response = await esiFetch(path, opts)
  return {
    json: await response.json(),
    pages: response.headers.get('x-pages'),
    lastModified: response.headers.get('last-modified'),
    expires: response.headers.get('expires'),
  }
}

// Conditional GET for the single-request snapshot endpoints (orders, wallet
// transactions, industry jobs): send the caller's stored ETag as If-None-Match
// and return { status, json, etag }. On 304 (Not Modified) ESI sends no body, so
// json is null and the caller skips re-processing an unchanged snapshot; the
// ETag is echoed on both 200 and 304 so the caller can refresh what it stored.
// One ETag covers the whole response here — safe only because these endpoints
// return the entire collection in a single, un-paginated request.
const esiConditionalJson = async (path, { access_token, params = {}, ifNoneMatch, label } = {}) => {
  const search = new URLSearchParams({ ...(access_token ? { token: access_token } : {}), ...params })
  const headers = { 'User-Agent': userAgent }
  if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch
  const response = await fetch(`${ESI_BASE}${path}?${search}`, { method: 'GET', headers })
  const etag = response.headers.get('etag')
  if (response.status === 304) return { status: 304, json: null, etag }
  if (!response.ok) {
    throw await esiError(response, path, label)
  }
  return { status: 200, json: await response.json(), etag }
}

// GET for endpoints where some ids are legitimately unreadable rather than
// broken: returns { status, json } and hands back json: null for the statuses
// the caller tolerates instead of throwing. Contract items are the case this
// exists for — a contract we can see in the list can still 403 (we're not a
// party to it any more) or 404 (deleted/expired past ESI's retention), and
// neither is a run-failing error.
const esiJsonTolerant = async (path, { access_token, params = {}, tolerate = [], label } = {}) => {
  const search = new URLSearchParams({ ...(access_token ? { token: access_token } : {}), ...params })
  const response = await fetch(`${ESI_BASE}${path}?${search}`, {
    method: 'GET',
    headers: { 'User-Agent': userAgent },
  })
  if (tolerate.includes(response.status)) return { status: response.status, json: null, pages: null }
  if (!response.ok) {
    throw await esiError(response, path, label)
  }
  // ESI sometimes answers 200 with an empty body where its spec promises a
  // 204 (seen on public contract items, 2026-10-09). That is "nothing to
  // read", not a failure, so it comes back as json: null like a tolerated
  // status rather than throwing on the JSON parse.
  const text = await response.text()
  return {
    status: response.status,
    json: text === '' ? null : JSON.parse(text),
    pages: response.headers.get('x-pages'),
  }
}

// The newer, kebab-case ESI endpoints (Equinox onward — e.g. mercenary dens)
// don't live under the legacy `/latest` base. They're the "compatibility date"
// API: the same host with no version segment, gated by an `X-Compatibility-Date`
// header that pins the response shape, and authenticated with a Bearer token
// rather than the legacy `?token=` query param. Pin a fixed date so the schema
// we decode against never shifts under us; bump it deliberately when adopting a
// newer field. See https://developers.eveonline.com/docs/services/esi/.
const ESI_BASE_COMPAT = 'https://esi.evetech.net'
const ESI_COMPATIBILITY_DATE = '2026-07-12'

const esiCompatJson = async (path, { access_token, params = {}, label } = {}) => {
  const qs = new URLSearchParams(params).toString()
  const headers = {
    'User-Agent': userAgent,
    'X-Compatibility-Date': ESI_COMPATIBILITY_DATE,
    Accept: 'application/json',
  }
  if (access_token) headers.Authorization = `Bearer ${access_token}`
  const response = await fetch(`${ESI_BASE_COMPAT}${path}${qs ? `?${qs}` : ''}`, { headers })
  if (!response.ok) {
    throw await esiError(response, path, label)
  }
  return response.json()
}

export const assets = (access_token, characterID, page = 1) =>
  esiPaged(`/characters/${characterID}/assets/`, {
    access_token,
    params: { page },
    label: `assets ${characterID} page=${page}`,
  })

export const blueprints = (access_token, characterID, page = 1) =>
  esiPaged(`/characters/${characterID}/blueprints/`, {
    access_token,
    params: { page },
    label: `blueprints ${characterID} page=${page}`,
  })

// Conditional (ETag-aware); returns { status, json, etag }. See esiConditionalJson.
export const transactions = (access_token, characterID, ifNoneMatch) =>
  esiConditionalJson(`/characters/${characterID}/wallet/transactions/`, {
    access_token,
    ifNoneMatch,
    label: `transactions ${characterID}`,
  })

// Conditional (ETag-aware); returns { status, json, etag }. See esiConditionalJson.
export const industryJobs = (access_token, characterID, ifNoneMatch) =>
  esiConditionalJson(`/characters/${characterID}/industry/jobs/`, {
    access_token,
    params: { include_completed: 'true' },
    ifNoneMatch,
    label: `industry jobs ${characterID}`,
  })

// The personal mining ledger: one row per day, solar system and ore type, with
// the quantity mined, for the trailing 30 days. Paged, so unconditional.
// Scope esi-industry.read_character_mining.v1.
export const characterMining = (access_token, characterID, page = 1) =>
  esiPaged(`/characters/${characterID}/mining/`, {
    access_token,
    params: { page },
    label: `characterMining ${characterID} page=${page}`,
  })

export const wallet = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/wallet/`, {
    access_token,
    label: `wallet ${characterID}`,
  })

// A character's open market orders (buy and sell). Not paginated — ESI returns
// every open order in one response. Conditional (ETag-aware); returns
// { status, json, etag }. See esiConditionalJson.
export const orders = (access_token, characterID, ifNoneMatch) =>
  esiConditionalJson(`/characters/${characterID}/orders/`, {
    access_token,
    ifNoneMatch,
    label: `orders ${characterID}`,
  })

// A character's saved ship fittings. Not paginated — ESI returns the whole
// library in one response — so it qualifies for a conditional GET; returns
// { status, json, etag }. See esiConditionalJson.
//
// ESI exposes only *personal* fittings: there is no corporation or alliance
// fittings endpoint, and the response carries no folder discriminator, so a
// doctrine fit copied to personal is indistinguishable from any other. See
// docs/fittings.md.
export const fittings = (access_token, characterID, ifNoneMatch) =>
  esiConditionalJson(`/characters/${characterID}/fittings/`, {
    access_token,
    ifNoneMatch,
    label: `fittings ${characterID}`,
  })

// Save a fitting to the character's in-game fitting library. The body is
// ESI's own fitting shape minus the id — { name, description, ship_type_id,
// items[{ type_id, flag, quantity }] } — which is exactly what
// character_fitting_over_time stores, so restoring an archived fit is a
// straight replay of a stored row. ESI mints the fitting_id and returns
// { fitting_id }: page a fit out and back in and it comes back with a new one,
// which is why the archive keys on content rather than on the game's id.
//
// Needs esi-fittings.write_fittings.v1. This, deleteFitting and sendMail are
// the only three calls in this file that change a character's game state.
export const createFitting = (access_token, characterID, fitting) =>
  esiJson(`/characters/${characterID}/fittings/`, {
    access_token,
    method: 'POST',
    body: fitting,
    label: `createFitting ${characterID}`,
  })

// Delete one saved fitting from the character's in-game library. Answers 204
// with no body, so there is nothing to parse — the caller learns only that it
// worked. Irreversible from CCP's side: the caller is responsible for having
// stored the fit first (see src/app/api/fittings/lib.ts, which writes the whole
// body to fitting_write_log before it ever gets here).
export const deleteFitting = async (access_token, characterID, fittingID) => {
  await esiFetch(`/characters/${characterID}/fittings/${fittingID}/`, {
    access_token,
    method: 'DELETE',
    label: `deleteFitting ${characterID} ${fittingID}`,
  })
}

// Send one EVE mail as the character. Needs esi-mail.send_mail.v1 — the third
// call in this file that changes game state, beside createFitting and
// deleteFitting. `mail` is { subject, body, recipients: [{ recipient_id,
// recipient_type }], approved_cost }; ESI answers 201 with the new mail id as
// a bare integer, which is what this returns. A recipient whose CSPA charge
// exceeds approved_cost fails the whole send (520). Irreversible — the caller
// logs the draft first (src/app/mail/lib.ts writes mail_send_log before it
// ever gets here).
export const sendMail = async (access_token, characterID, { subject, body, recipients, approved_cost = 0 }) =>
  Number(
    await esiJson(`/characters/${characterID}/mail/`, {
      access_token,
      method: 'POST',
      body: { subject, body, recipients, approved_cost },
      label: `sendMail ${characterID}`,
    })
  )

// A character's contracts — every contract they issued or were assigned,
// covering the last 30 days plus anything still outstanding or in progress.
// Page-numbered (x-pages), so it is deliberately NOT a conditional request: an
// ETag would only ever cover one page, and a 304 on page 1 says nothing about
// the rest.
export const contracts = (access_token, characterID, page = 1) =>
  esiPaged(`/characters/${characterID}/contracts/`, {
    access_token,
    params: { page },
    label: `contracts ${characterID} page=${page}`,
  })

// The item list of one contract. Immutable once the contract exists, so it is
// fetched once per contract and never re-polled. Tolerates 403 (no longer a
// party to it) and 404 (gone from ESI's retention window) as "no items we can
// ever read", which the caller records so the contract isn't retried forever.
export const contractItems = (access_token, characterID, contractID) =>
  esiJsonTolerant(`/characters/${characterID}/contracts/${contractID}/items/`, {
    access_token,
    tolerate: [403, 404],
    label: `contractItems ${characterID}/${contractID}`,
  })

// One page of a character's mail headers: the 50 newest, newest first, or the
// 50 older than `lastMailId` when given (ESI's only way to page — there is no
// count and no page number). Conditional: the newest page is what changes, so
// the character-mail job sends its stored ETag there and reads a 304 as "no new
// mail and no read-state change among the newest 50". Older pages go
// unconditional (no ifNoneMatch), since an ETag stored per character can only
// ever describe one of them. Returns { status, json, etag }; see
// esiConditionalJson. Needs esi-mail.read_mail.v1, as do the three below.
export const mailHeaders = (access_token, characterID, { lastMailId, ifNoneMatch } = {}) =>
  esiConditionalJson(`/characters/${characterID}/mail/`, {
    access_token,
    params: lastMailId != null ? { last_mail_id: lastMailId } : {},
    ifNoneMatch,
    label: `mailHeaders ${characterID}${lastMailId != null ? ` last_mail_id=${lastMailId}` : ''}`,
  })

// One mail with its body (EVE markup, kept verbatim by the caller). Immutable,
// so fetched once per mail. Tolerates 404 — a mail deleted in the client
// between listing and fetch — as json: null, which the caller stamps so the
// mail is never asked about again.
export const mail = (access_token, characterID, mailID) =>
  esiJsonTolerant(`/characters/${characterID}/mail/${mailID}/`, {
    access_token,
    tolerate: [404],
    label: `mail ${characterID}/${mailID}`,
  })

// The character's mail labels ({ labels[], total_unread_count }).
export const mailLabels = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/mail/labels/`, {
    access_token,
    label: `mailLabels ${characterID}`,
  })

// The mailing lists the character is on ([{ mailing_list_id, name }]) — the
// only source of a name for a `mailing_list` recipient id.
export const mailingLists = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/mail/lists/`, {
    access_token,
    label: `mailingLists ${characterID}`,
  })

// A corporation's contracts. Requires no in-game role beyond membership for
// corp-issued contracts. Page-numbered, same as the character endpoint.
export const corpContracts = (access_token, corporationID, page = 1) =>
  esiPaged(`/corporations/${corporationID}/contracts/`, {
    access_token,
    params: { page },
    label: `corpContracts ${corporationID} page=${page}`,
  })

// The item list of one corporation contract. Same once-only, tolerant contract
// as its per-character twin above.
export const corpContractItems = (access_token, corporationID, contractID) =>
  esiJsonTolerant(`/corporations/${corporationID}/contracts/${contractID}/items/`, {
    access_token,
    tolerate: [403, 404],
    label: `corpContractItems ${corporationID}/${contractID}`,
  })

export const character = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/`, {
    access_token,
    label: `character ${characterID}`,
  })

export const corpStructures = (access_token, corporationID, page = 1) =>
  esiPaged(`/corporations/${corporationID}/structures/`, {
    access_token,
    params: { page },
    label: `corpStructures ${corporationID} page=${page}`,
  })

export const corpAssets = (access_token, corporationID, page = 1) =>
  esiPaged(`/corporations/${corporationID}/assets/`, {
    access_token,
    params: { page },
    label: `corpAssets ${corporationID} page=${page}`,
  })

export const corpBlueprints = (access_token, corporationID, page = 1) =>
  esiPaged(`/corporations/${corporationID}/blueprints/`, {
    access_token,
    params: { page },
    label: `corpBlueprints ${corporationID} page=${page}`,
  })

export const corpIndustryJobs = (access_token, corporationID, page = 1) =>
  esiPaged(`/corporations/${corporationID}/industry/jobs/`, {
    access_token,
    params: { page, include_completed: 'true' },
    label: `corpIndustryJobs ${corporationID} page=${page}`,
  })

// A character's wallet journal: ESI keeps 30 days, paged. Same row shape as the
// corp journal minus the division (a character has one wallet).
export const characterWalletJournal = (access_token, characterID, page = 1) =>
  esiPaged(`/characters/${characterID}/wallet/journal/`, {
    access_token,
    params: { page },
    label: `characterWalletJournal ${characterID} page=${page}`,
  })

export const corpWalletJournal = (access_token, corporationID, division, page = 1) =>
  esiPaged(`/corporations/${corporationID}/wallets/${division}/journal/`, {
    access_token,
    params: { page },
    label: `corpWalletJournal ${corporationID} div=${division} page=${page}`,
  })

// Every wallet division's balance: [{ division, balance }]. Same scope and
// in-game roles as the journal. The corp-wallet-journal job stores it in
// corp_wallet, the independent control the ledger compares the journal's
// running balance with (docs/ledger/plan.md, I-9).
export const corpWallets = (access_token, corporationID) =>
  esiJson(`/corporations/${corporationID}/wallets/`, {
    access_token,
    label: `corpWallets ${corporationID}`,
  })

// A corp wallet division's market transactions (buys and sells). Like the
// character endpoint it is not page-numbered — ESI returns the most recent batch
// in one response (older history is reachable via from_id, which we don't need
// for an hourly sync). Requires the Accountant or Junior Accountant role in game.
export const corpTransactions = (access_token, corporationID, division) =>
  esiJson(`/corporations/${corporationID}/wallets/${division}/transactions/`, {
    access_token,
    label: `corpTransactions ${corporationID} div=${division}`,
  })

export const assetNames = (access_token, characterID, ids) =>
  esiJson(`/characters/${characterID}/assets/names/`, {
    access_token,
    method: 'POST',
    body: ids,
    label: `assetNames ${characterID}`,
  })

// Public (no token): every region id in New Eden, k-space and otherwise.
export const universeRegions = () =>
  esiJson(`/universe/regions/`, {
    label: 'universeRegions',
  })

// Public (no token): one page of a region's OUTSTANDING public contracts.
// Nothing closed is ever listed, and nothing says how a contract ended. ESI
// caches the listing for 30 minutes and serves 1000 contracts a page. Returns
// { json, pages, lastModified, expires }; see the public-contracts extract.
export const publicContracts = (regionID, page = 1) =>
  esiPagedWithMeta(`/contracts/public/${regionID}/`, {
    params: { page },
    label: `publicContracts ${regionID} page=${page}`,
  })

// Public (no token): one page of a public contract's items. Answers only item
// exchanges and auctions; a courier gets a 400, so never ask for one. 204
// ("expired or recently accepted") and 404 are tolerated as "gone", which the
// caller records so the contract is not asked about again.
export const publicContractItems = (contractID, page = 1) =>
  esiJsonTolerant(`/contracts/public/items/${contractID}/`, {
    params: { page },
    tolerate: [204, 404],
    label: `publicContractItems ${contractID} page=${page}`,
  })

// Public (no token): per-solar-system industry cost indices for every system
// with activity in it. Each entry is { solar_system_id, cost_indices: [{ activity, cost_index }] }.
export const industrySystems = () =>
  esiJson(`/industry/systems/`, {
    label: `industrySystems`,
  })

// Public (no token): CCP's adjusted price per type — the EIV price base. One
// unpaginated response (~15.8k rows); each entry is
// { type_id, adjusted_price, average_price? } (average_price is omitted for
// types CCP publishes no average for).
export const marketPrices = () =>
  esiJson(`/markets/prices/`, {
    label: `marketPrices`,
  })

// Public (no token): one page of a region's sell orders for one type. Each
// entry is { order_id, type_id, location_id, price, volume_remain, issued,
// is_buy_order, ... }; the second value is the x-pages header. Feeds the
// market-depth job.
export const regionSellOrders = (regionID, typeID, page = 1) =>
  esiPaged(`/markets/${regionID}/orders/`, {
    params: { type_id: typeID, order_type: 'sell', page },
    label: `regionSellOrders ${regionID} type=${typeID} page=${page}`,
  })

export const universeNames = (ids) =>
  esiJson(`/universe/names/`, {
    method: 'POST',
    body: ids,
    label: `universeNames(${ids.length})`,
  })

// Resolve a single player Upwell structure. Requires esi-universe.read_structures.v1
// and docking access for the token's character, else ESI returns 403.
export const universeStructure = (access_token, structureID) =>
  esiJson(`/universe/structures/${structureID}/`, {
    access_token,
    label: `universeStructure ${structureID}`,
  })

// Public (no token): every *fully public* player structure id — CCP's wording
// for a completely open access control list, which is why this is a small
// fraction of what's anchored in New Eden (886 ids as of 2026-08-12). Ids only;
// naming them still needs a token with access, or EVE Ref. Feeds the
// structure-directory job.
export const universeStructures = () =>
  esiJson(`/universe/structures/`, {
    label: 'universeStructures',
  })

// Public (no token): resolve a single NPC station. Returns { system_id, name,
// type_id, ... }; used to place clones parked in NPC stations in a solar system.
export const universeStation = (stationID) =>
  esiJson(`/universe/stations/${stationID}/`, {
    label: `universeStation ${stationID}`,
  })

// A character's current solar system (and station/structure, if docked).
export const characterLocation = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/location/`, {
    access_token,
    label: `location ${characterID}`,
  })

// A character's home clone plus every jump clone, each with its location and
// (for jump clones) the implants installed in it.
export const characterClones = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/clones/`, {
    access_token,
    label: `clones ${characterID}`,
  })

// The implants currently plugged into whichever clone body the character
// presently occupies.
export const characterImplants = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/implants/`, {
    access_token,
    label: `implants ${characterID}`,
  })

// The character's trained skills — { skills: [{ skill_id, active_skill_level,
// trained_skill_level, skillpoints_in_skill }], total_sp, unallocated_sp }.
// active_skill_level is the level currently in effect (what an omega/alpha clone
// can actually use); trained_skill_level is what's been trained regardless.
export const characterSkills = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/skills/`, {
    access_token,
    label: `skills ${characterID}`,
  })

// The ship the character is currently in — { ship_item_id, ship_name,
// ship_type_id }. This is the item_id of whichever ship the character is
// presently sitting in, docked or not, distinguishing it from any other ship
// the character owns that happens to be parked at the same location.
export const characterShip = (access_token, characterID) =>
  esiJson(`/characters/${characterID}/ship/`, {
    access_token,
    label: `ship ${characterID}`,
  })

export const characterAffiliations = (ids) =>
  esiJson(`/characters/affiliation/`, {
    method: 'POST',
    body: ids,
    label: `characterAffiliations(${ids.length})`,
  })

// The character's deployed Mercenary Dens — a full snapshot list of
// { id, planet_id }. Compatibility-date endpoint (see esiCompatJson).
export const characterMercenaryDens = (access_token, characterID) =>
  esiCompatJson(`/characters/${characterID}/structures/mercenary-dens`, {
    access_token,
    label: `mercenary-dens ${characterID}`,
  })

// One den's live status by id: state (Running/Paused/Disabled), development &
// anarchy evolution (each { amount, level }), infomorphs, reinforcement_timer
// ({ end }), and the skyhook it draws from. Compatibility-date endpoint.
export const characterMercenaryDen = (access_token, characterID, denID) =>
  esiCompatJson(`/characters/${characterID}/structures/mercenary-dens/${denID}`, {
    access_token,
    label: `mercenary-den ${characterID}/${denID}`,
  })

// Freelance jobs (docs/industry-project/design.md section 4). Compatibility-date
// endpoints with cursor pages: `after` is the cursor of the page before, and
// '0' starts at the job that changed longest ago (the listing is ordered by
// last_modified, oldest first). Each answers { cursor: { before, after }, … }.
export const FREELANCE_PAGE_LIMIT = 100

// A corporation's freelance jobs, public and ACL-protected: id, name, state,
// last_modified, progress { current, desired }, reward { initial, remaining }.
// Needs esi-corporations.read_freelance_jobs.v1 and the Project Manager role.
export const corpFreelanceJobs = (access_token, corporationID, after = '0') =>
  esiCompatJson(`/corporations/${corporationID}/freelance-jobs`, {
    access_token,
    params: { after, limit: FREELANCE_PAGE_LIMIT },
    label: `freelance-jobs corp ${corporationID} after=${after}`,
  })

// Who signed up for one of the corporation's freelance jobs: character id,
// name, state (Committed/Kicked/Resigned) and contributed progress. Same
// scope and role as the listing.
export const corpFreelanceJobParticipants = (access_token, corporationID, jobID, after = '0') =>
  esiCompatJson(`/corporations/${corporationID}/freelance-jobs/${jobID}/participants`, {
    access_token,
    params: { after, limit: FREELANCE_PAGE_LIMIT },
    label: `freelance-job participants ${corporationID}/${jobID} after=${after}`,
  })

// A corporation's PUBLIC freelance jobs, with no token: the listing shape, no
// ACL-protected job and no participant.
export const publicFreelanceJobs = (corporationID, after = '0') =>
  esiCompatJson(`/freelance-jobs`, {
    params: { corporation_id: corporationID, after, limit: FREELANCE_PAGE_LIMIT },
    label: `freelance-jobs public corp ${corporationID} after=${after}`,
  })

// One freelance job in full: the listing fields plus details, configuration
// (method and parameters), contribution and access_and_visibility. A public
// job needs no token; an ACL-protected one needs the token of a participant
// or of a manager of the corporation.
export const freelanceJob = (jobID, access_token) =>
  esiCompatJson(`/freelance-jobs/${jobID}`, {
    access_token,
    label: `freelance-job ${jobID}`,
  })
