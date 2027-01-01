import type { SupabaseClient } from '@supabase/supabase-js'
import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { map } from 'ramda'
import { Suspense } from 'react'

import { getSdeType } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../account/lib/establishedUser'
import { createServiceClient } from '@/utils/supabase/service'
import { parseShareParam } from '@/shareToken'
import { fetchAssetPath, regionSystemCrumbs, type Crumb } from '../../assetPath'
import { ShareUrlCleanup } from '../../shareUrlCleanup'
import { fetchOwners } from '../../owners'
import type { Owners } from '../../ownerFilter'
import { SkeletonTable } from '../../skeleton'
import { mainOwnerOf } from '../../ship/[itemId]/mainOwner'
import { MemoryPanel } from '../../ship/memory/memoryPanel'
import { kindOf } from '../../ship/memory/nativeVoice'
import { readShipMemory } from '../../ship/memory/read'
import { hideHolder, PRESENTED_OWNER_ID, UNNAMED_OWNER } from '../../ship/[itemId]/presentedOwner'
import { TypeIcon } from '../../typeIcon'
import { resolvePublicShare, resolveShareParams } from '../access'
import { CLOAKED_LOCATION, cloakCrumbs } from '../cloak'
import { recipientShareFlags } from '../shareFlags'
import { AssetShareDialog } from '../assetShareDialog'
import { AssetBrowser } from '../browser/browser'
import { loadChain, loadFolder } from '../browser/load'
import { refKey } from '../browser/model'
import { sharePath } from '../shareHint'
import { subjectGrantors } from '../placeShare'
import { type PlaceShare, PlaceShareDialog } from '../placeShareDialog'
import { fetchCorpPlaceShareDialogData, fetchPlaceShareDialogData, fetchShareDialogData } from '../shareData'
import styles from '../assets.module.css'
import { AppraisalPanel } from './appraisalPanel'
import { assetShareMetadata, assetShareViewport } from './card/metadata'
import { SHIP_CATEGORY_ID, fetchRootItems, type CharacterAsset, type CorpAsset } from './locationData'
import { LocationItems } from './locationItems'
import { fetchPlace } from './placeHeading'
import { SystemLocationsSection } from './systemLocationsSection'

// The location itself, when the id turns out to be one of our own items rather
// than a place — a ship or container the user drilled into.
type Self = Pick<CharacterAsset, 'item_id' | 'type_id' | 'location_id' | 'name'>

// Whether this id is one of the caller's own items, and whose. Both tables are
// probed at once and the character row wins: an item lives in exactly one of
// them, so the extra lookup is a cheap indexed miss rather than a second
// round trip waiting on the first to come back empty.
const fetchSelf = async (
  supabase: SupabaseClient,
  locationId: string,
  characterScope: string[] | null,
  corpScope: number[] | null
): Promise<{
  self: Self | null
  isOwnCharacterItem: boolean
  selfCorporationId: number | null
  holderId: string | null
}> => {
  let selfQuery = supabase
    .from('character_asset')
    .select('item_id, registration_id, type_id, location_id, name')
    .eq('item_id', locationId)
  if (characterScope) selfQuery = selfQuery.in('registration_id', characterScope)
  let corpSelfQuery = supabase
    .from('corp_asset')
    .select('item_id, corporation_id, type_id, location_id')
    .eq('item_id', locationId)
  if (corpScope) corpSelfQuery = corpSelfQuery.in('corporation_id', corpScope)

  const [{ data: characterSelf }, { data: corpSelf }] = await Promise.all([
    selfQuery.maybeSingle<Pick<CharacterAsset, 'item_id' | 'registration_id' | 'type_id' | 'location_id' | 'name'>>(),
    corpSelfQuery.maybeSingle<Pick<CorpAsset, 'item_id' | 'corporation_id' | 'type_id' | 'location_id'>>(),
  ])

  return {
    self: characterSelf ?? (corpSelf ? { ...corpSelf, name: null } : null),
    isOwnCharacterItem: characterSelf != null,
    // The corporation holding the item, when it is a corp asset — a structure
    // the corp owns is both an item and the place other owners park in, so
    // the share offer needs to know whose it is (subjectGrantors).
    selfCorporationId: !characterSelf && corpSelf ? Number(corpSelf.corporation_id) : null,
    // The character holding it, for a recipient's share flags (cloak).
    holderId: characterSelf?.registration_id ?? null,
  }
}

// The share-token path has no session to read owner names with, so they come
// from the resolved scope through the service client instead.
const fetchScopeOwners = async (
  supabase: SupabaseClient,
  scope: NonNullable<Awaited<ReturnType<typeof resolveShareParams>>>
): Promise<Owners> => {
  const characters = [...scope.characterNames]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
  let corpNames: Record<number, string> = {}
  if (scope.corporationIds.length > 0) {
    const { data } = await supabase.from('universe_name').select('id, name').in('id', scope.corporationIds)
    corpNames = Object.fromEntries(
      ((data ?? []) as Array<{ id: number | string; name: string }>).map((r) => [Number(r.id), r.name])
    )
  }
  const corporations = scope.corporationIds
    .map((id) => ({ id: String(id), name: corpNames[id] ?? `Corporation #${id}` }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { characters, corporations }
}

// The share asks to show the account's main: what replaces the holder in the
// owner column, and the row mask (presentedOwner.ts). Null when the main is
// the holder itself, since then there is nothing to hide. No main set still
// hides the holder: the share asked for that.
const presentedAsMain = async (
  scope: NonNullable<Awaited<ReturnType<typeof resolveShareParams>>>
): Promise<{ owners: Owners; hide: ReturnType<typeof hideHolder> } | null> => {
  const holderId = scope.registrationIds[0]
  if (holderId == null) return null
  const main = await mainOwnerOf(holderId)
  if (main?.isHolder) return null
  return {
    owners: { characters: [{ id: PRESENTED_OWNER_ID, name: (main?.owner ?? UNNAMED_OWNER).name }], corporations: [] },
    hide: hideHolder(scope.characterNames.get(holderId) ?? null),
  }
}

type AssetLocationPageProps = {
  params: Promise<{ locationId: string }>
  searchParams: Promise<{ token?: string; share?: string; hangar?: string }>
}

// The link preview a share link unfurls into in Discord, Slack or X
// (./card/metadata.ts). Nothing for the signed-in page, which is private.
export const generateMetadata = async ({ params, searchParams }: AssetLocationPageProps): Promise<Metadata> => {
  const { locationId } = await params
  const { token, share } = await searchParams
  return assetShareMetadata(locationId, share, token)
}

export const generateViewport = async ({ params, searchParams }: AssetLocationPageProps): Promise<Viewport> => {
  const { locationId } = await params
  const { token, share } = await searchParams
  return assetShareViewport(locationId, share, token)
}

// Directory browsing for a location's contents. Ships are their own thing —
// navigating to a ship's id redirects to /ship/[itemId]. Reachable
// authenticated (RLS scopes everything), or anonymously with a share link
// (?share=, or the legacy ?token=) or on the bare URL of something shared with
// everyone: those paths use the service-role client, so every query is
// explicitly filtered to the sharing user's characters/corps — a shared
// station view must never reveal other users' items parked in the same
// station.
//
// The page is deliberately split in two. What runs before the first byte is
// only what the answer depends on: the share/auth check, the root items, who
// this location is, and — because it decides whether this page is a redirect at
// all — whether the id names a ship. Everything expensive (the per-container
// subtree counts, and on a system page the whole-hangar location sweep) hangs
// off a Suspense boundary below, so the heading and breadcrumb don't wait on it.
const AssetLocationPage = async ({ params, searchParams }: AssetLocationPageProps) => {
  const { locationId } = await params
  const { token, share, hangar: rawHangar } = await searchParams
  const hangar = rawHangar && /^[A-Za-z0-9]{1,40}$/.test(rawHangar) ? rawHangar : null

  const linked = token || share ? await resolveShareParams({ token, share }, locationId) : null
  if ((token || share) && !linked) notFound()

  // No link: the caller's own session reads under RLS. No session either: the
  // bare URL is itself the link when the container or place is shared with
  // everyone (resolvePublicShare); anything else sends the visitor home.
  const session = linked ? null : await createClient()
  const signedIn = session ? (await establishedUser(session)) != null : false
  const scope = linked ?? (session && !signedIn ? await resolvePublicShare(locationId) : null)
  if (!scope && !signedIn) redirect('/')
  const supabase = scope || !session ? createServiceClient() : session

  // The browser (docs/asset-browser.md), for the caller's own session only: a
  // share keeps the plain table below, scoped to the sharer. Every folder from
  // the systems list down to this one is read at once, for the first paint.
  const browserPromise = scope
    ? null
    : loadChain(supabase, { id: locationId, hangar }).then(async (chain) => ({
        chain,
        folders: Object.fromEntries(
          await Promise.all(
            chain.map(async (step) => [refKey(step.ref), await loadFolder(supabase, step.ref)] as const)
          )
        ),
      }))

  // In the token path every query must stay inside the sharer's scope; an
  // empty corp list still needs a filter that matches nothing.
  const characterScope = scope?.registrationIds ?? null
  const corpScope = scope ? (scope.corporationIds.length > 0 ? scope.corporationIds : [-1]) : null

  // Nothing here depends on anything else here, so it all goes out at once.
  // These used to run one after another, each waiting on a round trip that had
  // no reason to wait.
  const [{ rootItems, currentShipItemIds }, { self, isOwnCharacterItem, selfCorporationId, holderId }, owners] =
    await Promise.all([
      fetchRootItems(supabase, locationId, characterScope, corpScope),
      fetchSelf(supabase, locationId, characterScope, corpScope),
      // Owner names for the filter dropdown: the caller's own owners, or — in the
      // token path — the sharer's characters/corps, resolved through the service
      // client (the anonymous viewer has no session to read them with).
      scope ? fetchScopeOwners(supabase, scope) : fetchOwners(),
    ])

  // A share that shows the account's main (character_asset_share.show_as_main):
  // the owner column, the rows' owner ids and any name carrying the holder's
  // name must not lead back to the character holding the items. A signed share
  // has exactly one grantor registration.
  const presented = scope?.showAsMain ? await presentedAsMain(scope) : null
  const shownRootItems = presented ? map(presented.hide, rootItems) : rootItems
  const shownSelf = self && presented ? presented.hide(self) : self
  const shownOwners = presented ? presented.owners : owners

  // A share that cloaks the location (character_asset_share.cloak_location):
  // the page says "Location cloaked" and draws no place, ship or container
  // above the item (../cloak.ts). A link or public share carries the flag in
  // its scope; a signed-in recipient reads it off the share rows aimed at them.
  // A holder of the caller's own (in the caller's owner list) is never
  // cloaked from them.
  const cloaked = scope
    ? scope.cloakLocation
    : holderId != null && !owners.characters.some((c) => c.id === holderId)
      ? (await recipientShareFlags(supabase, holderId, locationId)).cloakLocation
      : false

  // The self type answers two questions at once — what to call this container,
  // and whether it's a ship — off one process-cached SDE read.
  const selfType = self ? await getSdeType(Number(self.type_id)) : null

  // A ship is its own page, not a directory level (a share link stays valid
  // through the redirect — a signed link covers the whole shared subtree, a
  // legacy token is bound to this same id). The redirect is also where a
  // legacy `<shareId>.<signature>` param sheds its id half.
  // The caller's own ship opens as a folder in the browser, its hangars inside.
  const isShip = self != null && selfType?.categoryID === SHIP_CATEGORY_ID
  if (isShip && scope) {
    const shipShare = share ? parseShareParam(share).signature : undefined
    redirect(`/ship/${locationId}${shipShare ? `?share=${shipShare}` : token ? `?token=${token}` : ''}`)
  }

  // Share dialog data for one of the caller's own characters' items: the one
  // subject with a single grantor by construction — nothing of another owner's
  // roots at a ship or a can — and the one whose share is per-registration
  // (show-as-main). Returns null unless the caller really owns it (visibility
  // alone can now mean "shared with me"). Started rather than awaited: whether
  // the item is ours was settled above, so this overlaps the heading work below
  // instead of queueing behind it.
  const shareDataPromise = scope || !self || !isOwnCharacterItem ? null : fetchShareDialogData(supabase, locationId)

  // Everything else is shared as live lists per grantor
  // (docs/sharing-layer/15-place-share.md, 17-share-subjects.md): the
  // account's characters' items here, and each corporation's. The grantors
  // are every owner of the caller's holding a root here, plus the corporation
  // the subject belongs to when it is a corp item — a structure the corp owns
  // is both the item and the place everyone else parks in, and the corp's
  // item share and place share are one row. Kinds come from the unmasked root
  // items and the caller's own owner list, so items someone else shared with
  // the caller never offer a share.
  const placeSharesPromise: Promise<PlaceShare[]> =
    scope || (self && isOwnCharacterItem)
      ? Promise.resolve([])
      : Promise.all(
          subjectGrantors(
            selfCorporationId,
            rootItems.map((i) => i.owner_id),
            owners
          ).map(async (grantor) => ({
            grantor,
            data:
              grantor.kind === 'character'
                ? await fetchPlaceShareDialogData(supabase, locationId)
                : await fetchCorpPlaceShareDialogData(supabase, locationId, grantor.corporationId),
          }))
        ).then((shares) => shares.filter((s): s is PlaceShare => s.data != null))

  // Where this location lives: the full container chain up to its root place,
  // rendered as the breadcrumb above the heading. A bare place (station /
  // structure / system) has no ancestry, so its path is just the Assets root.
  // The ancestry RPC is skipped in the token path: it would walk unscoped as
  // service_role, and a shared hangar shouldn't reveal where it lives anyway.
  let heading: string
  let crumbs: Crumb[] = [{ href: '/asset', label: 'Assets', nav: true }]
  let systemName: string | undefined
  // True when the id is a solar system: its heading is the system name, and it
  // lists the stations/structures in the system where we hold assets rather
  // than only the items floating in its space.
  let isSolarSystem = false
  let systemId: number | null = null

  if (self) {
    // A container: title it by its custom name (if any) plus type. The type
    // name is already in hand from the redirect check above, so naming it costs
    // no round trip of its own.
    const typeName = selfType?.name ?? `#${self.type_id}`
    const selfName = shownSelf?.name ?? null
    heading = selfName && selfName !== typeName ? `${selfName} (${typeName})` : typeName
    if (!scope) crumbs = cloaked ? cloakCrumbs(crumbs) : await fetchAssetPath(locationId, supabase)
  } else {
    const place = await fetchPlace(supabase, locationId, corpScope, rootItems[0]?.location_type ?? null)
    heading = place.heading
    isSolarSystem = place.isSolarSystem
    systemId = place.systemId ?? null
    systemName = place.systemName

    // Breadcrumb: region › system for this place (the place itself is the
    // heading). For a bare solar system the system is the heading, so only the
    // region shows. Falls back to the Assets root when it can't be placed.
    const prefix = await regionSystemCrumbs(place.systemId, place.systemName, place.isSolarSystem)
    if (prefix.length > 0) {
      crumbs = prefix
      // The system now lives in the breadcrumb (region › system), so drop the
      // redundant "System:" line below the heading. Kept only in the Assets
      // fallback, where the breadcrumb can't show the system.
      systemName = undefined
    }
  }

  // The item's memory (docs/ship-memory.md "Extension: every singleton"): a
  // container's, a module's, any held singleton's, read as the ship page
  // reads a hull's — on the holder's own session, or on the service role once
  // the share resolved (the item having come through the share scope is the
  // proof it reaches the viewer). Never on a share that shows the account's
  // main: that share promises nothing leads to the holder, and no code can
  // check free text for that. A place has no memory.
  const memoryPromise =
    self == null || presented != null || cloaked
      ? Promise.resolve(null)
      : readShipMemory(scope ? createServiceClient() : supabase, locationId)

  const [characterShareData, placeShares, memory, browser] = await Promise.all([
    shareDataPromise,
    placeSharesPromise,
    memoryPromise,
    browserPromise,
  ])

  // A corp item nobody else roots at — a can, an office — keeps the plain item
  // dialog it had before phase 17: its one grantor is the corporation holding
  // it. Only a subject with more than one grantor, or a bare place, gets the
  // chooser.
  const soleCorpShare =
    self &&
    placeShares.length === 1 &&
    placeShares[0].grantor.kind === 'corporation' &&
    placeShares[0].grantor.ownsPlace
      ? placeShares[0].data
      : null
  const shareData = characterShareData ?? soleCorpShare

  const items = (
    <Suspense fallback={<ItemsFallback />}>
      <LocationItems
        supabase={supabase}
        locationId={locationId}
        rootItems={shownRootItems}
        currentShipItemIds={currentShipItemIds}
        owners={shownOwners}
        linkable={!scope}
      />
    </Suspense>
  )

  return (
    <>
      {share && <ShareUrlCleanup />}
      <div className={styles.header}>
        <h1 className="serif">
          {/* A container drilled into is an item like any other, so it wears its
              own icon; a station/structure/system has no type id to draw one from. */}
          {self ? <TypeIcon id={Number(self.type_id)} size={32} /> : null}
          {heading}
        </h1>
        <div className={styles.headerActions}>
          {/* Prices this whole place in one request — the same endpoint each row
              uses, just aimed at the location instead of an item. */}
          {isShip && !scope ? <Link href={`/ship/${locationId}`}>Fitting</Link> : null}
          {!scope ? <AppraisalPanel targets={[locationId]} label="Appraise everything here" /> : null}
          {/* One Share button. An item of the caller's own — a character's, or
              a corp's that nobody else roots at — gets the item dialog; a place,
              or a corp structure others park in, gets the chooser over every
              grantor of the caller's with something here. Never something
              merely shared with the viewer. */}
          {shareData ? (
            <AssetShareDialog
              itemId={locationId}
              subjectLabel="item"
              urlPath={`/asset/${locationId}`}
              path={sharePath(crumbs, heading)}
              data={shareData}
            />
          ) : placeShares.length > 0 ? (
            <PlaceShareDialog placeId={locationId} placeName={heading} shares={placeShares} />
          ) : null}
        </div>
      </div>
      {cloaked ? <p>{CLOAKED_LOCATION}</p> : null}
      {systemName && systemName !== heading ? (
        <p>
          System: <span className="serif">{systemName}</span>
        </p>
      ) : null}

      {/* A singleton with nothing inside — a fitted module, an empty can — is
          here for its memory; an empty contents table would only say so twice. */}
      {browser ? (
        <AssetBrowser chain={browser.chain} folders={browser.folders} owners={owners} />
      ) : self != null && rootItems.length === 0 ? null : isSolarSystem ? (
        <>
          {!scope && systemId != null ? (
            <Suspense fallback={<SystemLocationsFallback />}>
              <SystemLocationsSection supabase={supabase} locationId={locationId} systemId={systemId} owners={owners} />
            </Suspense>
          ) : null}
          {/* Items floating directly in the system's space (not docked in any of
              its stations) — usually none, so only shown when present. */}
          {rootItems.length > 0 ? (
            <>
              <h2 className="serif">In space</h2>
              {items}
            </>
          ) : null}
        </>
      ) : (
        items
      )}
      {self != null ? <MemoryPanel memory={memory} keeps={selfType == null ? 'item' : kindOf(selfType)} /> : null}
    </>
  )
}
export default AssetLocationPage

// Same shape the route's loading.tsx uses, so a streamed-in table and a
// freshly-navigated one look like the same page at the same stage.
const ItemsFallback = () => (
  <SkeletonTable
    columns={['Quantity', 'Item', 'Volume (m³)', 'Group', 'Category', 'Owner', 'Hangar', 'Contents']}
    numeric={['Quantity', 'Volume (m³)', 'Contents']}
    rows={8}
  />
)

const SystemLocationsFallback = () => <SkeletonTable columns={['Location', 'Items']} numeric={['Items']} rows={5} />
