# Asset browser

The `/asset` pages show the hangars as a file browser, like the macOS Finder.
philihp asked for it on 2027-01-01. The mock-ups are on the design canvas
"Asset browser as a filesystem"; philihp picked Miller columns.

## What the user sees

- **Favorites** on the left. The first visit saves the five busiest systems
  there. The star in the toolbar adds or removes the folder in front. The list
  is kept in the browser's `localStorage` (`assetBrowser.favorites`), so it
  does not follow the user to another device.
- **Three views**, as in the Finder: icons, list and columns. The choice is
  kept in `localStorage` (`assetBrowser.view`). The icons and list views show a
  breadcrumb at the top. The list view unfolds a folder in place (caret right
  when folded, down when open).
- **The levels**: systems, then stations and structures, then ships and
  containers. A ship or a corporation Office splits into hangars (the fitting
  slots are one "Fitted" hangar, the fighter tubes one "Fighter Bay", each
  other location flag its own hangar; `CorpSAG1`–`7` are divisions). A hangar
  has the address `/asset/<id>?hangar=<key>`.
- **Sort** by name, count, value, volume, value per m³ and size. In a station,
  containers come first, then ships, then loose stacks; the sort orders the
  rows inside each group. Size orders structures Keepstar, Sotiyo, Fortizar,
  Azbel, Tatara, Astrahus, Raitaru, Athanor, then any other structure (Metenox,
  Ansiblex and so on), then NPC stations. A faction hull takes the place of its
  base hull.
- **Search**: the Search button, or ⌘K / Ctrl+K, opens a filter on the folder
  in front. Enter, or the link below it, searches every asset
  (`/asset/search`).
- **Phones**: under 700 px the favourites become a strip at the top, and the
  column view shows one column with a button up one level.

## The address bar and the back button

Each folder that opens is a `router.push` to its own URL, so the back button
walks back through the folders. The browser state (folders read, figures,
view, sort, favourites, the chain being opened) lives in
`AssetBrowserProvider`, which `src/app/asset/layout.tsx` holds, so it
survives the move from one `/asset` page to the next. A click draws the new
folder at once from that store (`pending`); the server's page takes over
when it arrives. `[locationId]/loading.tsx` draws the same pending chain.

The page's heading, share button, appraisal and memory panel still come from
the server for the folder in front. A share link (`?share=`, `?token=`, or a
public share) keeps the old table, scoped to the sharer, and a shared ship
still goes to `/ship`. The caller's own ship opens as a folder; the
"Fitting" link goes to `/ship`.

## Speed

philihp: "these views all load really fast, so don't add values that need to
be calculated (like price). those should be loaded on demand with an inner
suspense boundary."

- `loadFolder` (`src/app/asset/browser/load.ts`) reads only rows and the
  process-cached SDE: `asset_location_summary_cache` for the systems and
  places, `fetchRootItems` for what is directly in a place or an item.
- `loadFigures` is the slow half: `asset_folder_lines(parent)` walks the
  subtree of each row (both hangars, invoker rights, depth 64), and each type
  is priced at the Jita split (mean of best bid and best ask from
  `market_price`, one side when only one exists). A row gets its value and the
  number of items inside it. Places and systems get no value; that is the
  appraisal's job.
- The client asks for figures per folder after the rows are drawn, through
  `/api/asset/folder?part=figures`, inside a Suspense boundary per folder.
- The server reads every folder of the chain at once for the first paint.

## Files

- `src/app/asset/browser/model.ts`: pure rules (hangars, size ladder, sort,
  favourites, addresses). Tested in `test/assetBrowser.test.ts`.
- `src/app/asset/browser/load.ts`: `loadFolder`, `loadFigures`, `loadChain`.
- `src/app/asset/browser/store.tsx`: the provider.
- `src/app/asset/browser/browser.tsx`: the views.
- `src/app/api/asset/folder/route.ts`: folder and figure reads for the client.
- `asset_folder_lines()`: migration `20270101215300`,
  `test/sql/asset_folder_lines.sql`.
