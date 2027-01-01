'use client'

// The asset browser (docs/asset-browser.md): Finder's three views over the
// caller's hangars — as icons, as list, as columns — with a Favorites list on
// the left. The address bar holds the folder in front; every folder opened is
// a history push, so the back button walks back through them.
//
// The rows draw from plain reads only. Value and contents come after, per
// folder, inside their own Suspense boundary (philihp 2027-01-01).
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Suspense,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'

import { OwnerSelect, useOwnerFilter, type Owners } from '../../ownerFilter'
import { TypeIcon } from '../../typeIcon'
import { OWNER_STORAGE_KEY } from '../filterKey'
import styles from './browser.module.css'
import type { ChainStep } from './load'
import {
  ROOT,
  SORT_KEYS,
  SORT_LABEL,
  compactIsk,
  countOf,
  densityOf,
  formatVolume,
  refHref,
  refKey,
  sameRef,
  shownQuantity,
  sortHangars,
  sortRows,
  visibleFor,
  type Favorite,
  type Figures,
  type Folder,
  type FolderRef,
  type Row,
  type SortKey,
} from './model'
import { useBrowserStore, type View } from './store'

const FAVORITES_SEEDED = 5

const noop = () => () => {}
// True once in the browser: the server has no session cookie to send with a
// folder read, so nothing is fetched before hydration.
const useMounted = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false
  )

const chainKey = (chain: ChainStep[]) => chain.map((s) => refKey(s.ref)).join('/')

// ── reading folders ────────────────────────────────────────────────────────

type Seeded = Record<string, Folder>

// A folder the server sent, one read before, or one to read now (suspends).
const useFolder = (ref: FolderRef, seeded: Seeded): Folder | null => {
  const store = useBrowserStore()
  const mounted = useMounted()
  const key = refKey(ref)
  const known = seeded[key] ?? store.folders[key]
  if (known) return known
  if (!mounted) return null
  return use(store.folderFor(ref))
}

// Figures for one folder: rendered first with none, then again once they are
// in. The boundary is per folder, so a slow station never holds the others.
const WithFigures = ({ folder, children }: { folder: Folder; children: (figures: Figures | null) => ReactNode }) => {
  const mounted = useMounted()
  const fallback = children(null)
  if (!mounted || folder.ref.id === ROOT) return fallback
  return (
    <Suspense fallback={fallback}>
      <FiguresRead folder={folder}>{children}</FiguresRead>
    </Suspense>
  )
}

const FiguresRead = ({ folder, children }: { folder: Folder; children: (figures: Figures | null) => ReactNode }) => {
  const store = useBrowserStore()
  return children(use(store.figuresFor(folder.ref)))
}

// ── the rows of a folder ───────────────────────────────────────────────────

const useShownRows = (folder: Folder, figures: Figures | null, ownerId: string, filter: string): Row[] => {
  const store = useBrowserStore()
  return useMemo(() => {
    const needle = filter.trim().toLocaleLowerCase('en')
    const kept = folder.rows
      .filter(visibleFor(ownerId))
      .filter(
        (row) =>
          needle === '' ||
          row.name.toLocaleLowerCase('en').includes(needle) ||
          (row.typeName ?? '').toLocaleLowerCase('en').includes(needle)
      )
    return folder.rows.every((row) => row.kind === 'hangar')
      ? sortHangars(kept)
      : sortRows(kept, store.sort, figures ?? {})
  }, [folder, figures, ownerId, filter, store.sort])
}

const FolderGlyph = ({ kind, size }: { kind: Row['kind']; size: number }) => (
  <svg className={styles.glyph} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" data-kind={kind}>
    {kind === 'system' ? (
      <>
        <circle cx="12" cy="12" r="4" />
        <ellipse cx="12" cy="12" rx="10" ry="4.5" fill="none" />
      </>
    ) : (
      <path d="M2 6.5A1.5 1.5 0 0 1 3.5 5h5l2 2h10A1.5 1.5 0 0 1 22 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18.5z" />
    )}
  </svg>
)

const RowIcon = ({ row, size }: { row: Row; size: number }) =>
  row.typeId == null ? (
    <FolderGlyph kind={row.kind} size={size} />
  ) : (
    <TypeIcon id={row.typeId} size={size} categoryID={row.categoryId} isBlueprintCopy={row.isBlueprintCopy} />
  )

const countText = (row: Row, figure: Figures[string] | undefined, figures: Figures | null, ownerId: string) => {
  if (row.kind === 'system' || row.kind === 'place') return shownQuantity(row, ownerId).toLocaleString('en-US')
  if (row.kind === 'item') return row.quantity.toLocaleString('en-US')
  if (row.kind === 'hangar' && figures == null) return row.quantity.toLocaleString('en-US')
  return figure == null ? '' : countOf(row, figure).toLocaleString('en-US')
}

const emptyText = (folder: Folder, filter: string) =>
  folder.failed ? 'Could not load this folder' : filter ? 'No match' : 'Empty'

const Pending = () => <span className={styles.pending} aria-label="loading" />

// What a click on a row does: open it as the next folder, go to its own page,
// or nothing for a plain stack.
type Opener = (row: Row) => void

const RowLink = ({
  row,
  onOpen,
  className,
  children,
  ariaCurrent,
}: {
  row: Row
  onOpen: Opener
  className: string
  children: ReactNode
  ariaCurrent?: boolean
}) => {
  if (row.target)
    return (
      <a
        href={refHref(row.target)}
        className={className}
        aria-current={ariaCurrent ? 'true' : undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
          event.preventDefault()
          onOpen(row)
        }}
      >
        {children}
      </a>
    )
  if (row.page)
    return (
      <Link href={row.page} className={className}>
        {children}
      </Link>
    )
  return <span className={className}>{children}</span>
}

const RowName = ({ row }: { row: Row }) => (
  <span className={styles.name}>
    <span className={styles.nameText}>{row.name}</span>
    {row.typeName ? <span className={styles.typeName}>{row.typeName}</span> : null}
    {row.isCurrentShip ? <span className={styles.tag}>active</span> : null}
  </span>
)

// ── columns ────────────────────────────────────────────────────────────────

const Column = ({
  step,
  selected,
  seeded,
  ownerId,
  filter,
  onOpen,
  onBack,
}: {
  step: ChainStep
  selected: FolderRef | null
  seeded: Seeded
  ownerId: string
  filter: string
  onOpen: Opener
  onBack: (() => void) | null
}) => (
  <section className={styles.column} aria-label={step.label} data-selected={selected ? 'true' : undefined}>
    <div className={styles.columnHead}>
      {onBack ? (
        <button type="button" className={`quiet ${styles.back}`} onClick={onBack} aria-label="Up one folder">
          ‹
        </button>
      ) : null}
      <span className={styles.columnTitle}>{step.label}</span>
    </div>
    <Suspense fallback={<SkeletonRows />}>
      <ColumnBody step={step} selected={selected} seeded={seeded} ownerId={ownerId} filter={filter} onOpen={onOpen} />
    </Suspense>
  </section>
)

const ColumnBody = ({
  step,
  selected,
  seeded,
  ownerId,
  filter,
  onOpen,
}: {
  step: ChainStep
  selected: FolderRef | null
  seeded: Seeded
  ownerId: string
  filter: string
  onOpen: Opener
}) => {
  const folder = useFolder(step.ref, seeded)
  if (!folder) return <SkeletonRows />
  return (
    <WithFigures folder={folder}>
      {(figures) => (
        <ColumnRows
          folder={folder}
          figures={figures}
          selected={selected}
          ownerId={ownerId}
          filter={filter}
          onOpen={onOpen}
        />
      )}
    </WithFigures>
  )
}

const ColumnRows = ({
  folder,
  figures,
  selected,
  ownerId,
  filter,
  onOpen,
}: {
  folder: Folder
  figures: Figures | null
  selected: FolderRef | null
  ownerId: string
  filter: string
  onOpen: Opener
}) => {
  const rows = useShownRows(folder, figures, ownerId, filter)
  if (rows.length === 0) return <p className={styles.empty}>{emptyText(folder, filter)}</p>
  return (
    <ul className={styles.columnList}>
      {rows.map((row) => {
        const isSelected = row.target != null && selected != null && sameRef(row.target, selected)
        return (
          <li key={row.key}>
            <RowLink row={row} onOpen={onOpen} className={styles.columnRow} ariaCurrent={isSelected}>
              <RowIcon row={row} size={20} />
              <RowName row={row} />
              <span className={styles.count}>
                {countText(row, figures?.[row.key], figures, ownerId) || (figures == null ? <Pending /> : '')}
              </span>
              <span className={styles.chevron} aria-hidden="true">
                {row.target ? '›' : ''}
              </span>
            </RowLink>
          </li>
        )
      })}
    </ul>
  )
}

const SkeletonRows = () => (
  <ul className={styles.columnList} aria-hidden="true">
    {[0, 1, 2, 3, 4, 5].map((i) => (
      <li key={i} className={styles.skeletonRow} />
    ))}
  </ul>
)

const ColumnsView = ({
  chain,
  seeded,
  ownerId,
  filter,
  onOpenAt,
}: {
  chain: ChainStep[]
  seeded: Seeded
  ownerId: string
  filter: string
  onOpenAt: (index: number) => Opener
}) => {
  const strip = useRef<HTMLDivElement>(null)
  const key = chainKey(chain)
  // The newest column in view, as Finder does.
  useEffect(() => {
    const el = strip.current
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' })
  }, [key])
  return (
    <div className={styles.columns} ref={strip}>
      {chain.map((step, i) => (
        <Column
          key={refKey(step.ref)}
          step={step}
          selected={chain[i + 1]?.ref ?? null}
          seeded={seeded}
          ownerId={ownerId}
          filter={i === chain.length - 1 ? filter : ''}
          onOpen={onOpenAt(i)}
          onBack={i > 0 && i === chain.length - 1 ? () => onOpenAt(i - 2)(stepRow(chain[i - 1])) : null}
        />
      ))}
    </div>
  )
}

// A chain step dressed as a row, to reopen it.
const stepRow = (step: ChainStep): Row => ({
  key: refKey(step.ref),
  kind: 'container',
  target: step.ref,
  page: null,
  name: step.label,
  typeName: null,
  typeId: null,
  categoryId: null,
  isBlueprintCopy: false,
  ownerId: null,
  counts: null,
  quantity: 0,
  volume: null,
  sizeRank: null,
  isCurrentShip: false,
})

// ── list ───────────────────────────────────────────────────────────────────

const LIST_COLUMNS: readonly SortKey[] = ['count', 'value', 'volume', 'density']

const ListView = ({
  folder,
  ownerId,
  filter,
  onOpen,
}: {
  folder: Folder
  ownerId: string
  filter: string
  onOpen: Opener
}) => {
  const store = useBrowserStore()
  const arrow = (key: SortKey) => (store.sort.key === key ? (store.sort.dir === 'asc' ? ' ▲' : ' ▼') : '')
  return (
    <table className={`retro ${styles.list}`}>
      <thead>
        <tr>
          <th className={styles.nameHead}>
            <button type="button" className={`quiet ${styles.sortHead}`} onClick={() => store.setSort('name')}>
              Name{arrow('name')}
            </button>
          </th>
          {LIST_COLUMNS.map((key) => (
            <th key={key} className={`num ${styles[`col_${key}`] ?? ''}`}>
              <button type="button" className={`quiet ${styles.sortHead}`} onClick={() => store.setSort(key)}>
                {SORT_LABEL[key]}
                {arrow(key)}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <ListRows folder={folder} depth={0} ownerId={ownerId} filter={filter} onOpen={onOpen} />
      </tbody>
    </table>
  )
}

const ListRows = ({
  folder,
  depth,
  ownerId,
  filter,
  onOpen,
}: {
  folder: Folder
  depth: number
  ownerId: string
  filter: string
  onOpen: Opener
}) => (
  <WithFigures folder={folder}>
    {(figures) => (
      <ListRowsWith folder={folder} figures={figures} depth={depth} ownerId={ownerId} filter={filter} onOpen={onOpen} />
    )}
  </WithFigures>
)

const ListRowsWith = ({
  folder,
  figures,
  depth,
  ownerId,
  filter,
  onOpen,
}: {
  folder: Folder
  figures: Figures | null
  depth: number
  ownerId: string
  filter: string
  onOpen: Opener
}) => {
  const store = useBrowserStore()
  const rows = useShownRows(folder, figures, ownerId, depth === 0 ? filter : '')
  if (rows.length === 0)
    return (
      <tr>
        <td
          colSpan={1 + LIST_COLUMNS.length}
          className={styles.empty}
          style={{ paddingLeft: `${depth * 1.25 + 1.5}rem` }}
        >
          {emptyText(folder, filter)}
        </td>
      </tr>
    )
  return (
    <>
      {rows.map((row) => {
        const figure = figures?.[row.key]
        const open = row.target != null && store.expanded.includes(refKey(row.target))
        const value = figure?.value ?? null
        const density = densityOf(row, figure)
        return (
          <ListEntry key={row.key} row={row} open={open} depth={depth} ownerId={ownerId} onOpen={onOpen}>
            <td className="num">{countText(row, figure, figures, ownerId) || (figures == null ? <Pending /> : '')}</td>
            <td
              className={`num ${styles.col_value}`}
              title={value == null ? undefined : `${Math.round(value).toLocaleString('en-US')} ISK`}
            >
              {figures == null && row.kind !== 'system' && row.kind !== 'place' ? <Pending /> : compactIsk(value)}
            </td>
            <td className={`num ${styles.col_volume}`}>{formatVolume(row.volume)}</td>
            <td className={`num ${styles.col_density}`}>{density == null ? '' : compactIsk(density)}</td>
          </ListEntry>
        )
      })}
    </>
  )
}

const ListEntry = ({
  row,
  open,
  depth,
  ownerId,
  onOpen,
  children,
}: {
  row: Row
  open: boolean
  depth: number
  ownerId: string
  onOpen: Opener
  children: ReactNode
}) => {
  const store = useBrowserStore()
  return (
    <>
      <tr>
        <td>
          <span className={styles.listName} style={{ paddingLeft: `${depth * 1.25}rem` }}>
            {row.target ? (
              <button
                type="button"
                className={`quiet ${styles.caret}`}
                aria-expanded={open}
                aria-label={open ? `Fold ${row.name}` : `Unfold ${row.name}`}
                onClick={() => row.target && store.toggleExpanded(row.target)}
              >
                <span data-open={open ? 'true' : undefined}>›</span>
              </button>
            ) : (
              <span className={styles.caretSpace} />
            )}
            <RowLink row={row} onOpen={onOpen} className={styles.listLink}>
              <RowIcon row={row} size={20} />
              <RowName row={row} />
            </RowLink>
          </span>
        </td>
        {children}
      </tr>
      {/* A folder unfolded in place: its rows join the table below it. */}
      {open && row.target ? (
        <Suspense
          fallback={
            <tr>
              <td colSpan={1 + LIST_COLUMNS.length}>
                <span className={styles.pending} style={{ marginLeft: `${(depth + 1) * 1.25 + 1.5}rem` }} />
              </td>
            </tr>
          }
        >
          <NestedRows target={row.target} depth={depth + 1} ownerId={ownerId} onOpen={onOpen} />
        </Suspense>
      ) : null}
    </>
  )
}

const NestedRows = ({
  target,
  depth,
  ownerId,
  onOpen,
}: {
  target: FolderRef
  depth: number
  ownerId: string
  onOpen: Opener
}) => {
  const folder = useFolder(target, {})
  if (!folder) return null
  return <ListRows folder={folder} depth={depth} ownerId={ownerId} filter="" onOpen={onOpen} />
}

// ── icons ──────────────────────────────────────────────────────────────────

const IconsView = ({
  folder,
  ownerId,
  filter,
  onOpen,
}: {
  folder: Folder
  ownerId: string
  filter: string
  onOpen: Opener
}) => (
  <WithFigures folder={folder}>
    {(figures) => <IconsGrid folder={folder} figures={figures} ownerId={ownerId} filter={filter} onOpen={onOpen} />}
  </WithFigures>
)

const IconsGrid = ({
  folder,
  figures,
  ownerId,
  filter,
  onOpen,
}: {
  folder: Folder
  figures: Figures | null
  ownerId: string
  filter: string
  onOpen: Opener
}) => {
  const rows = useShownRows(folder, figures, ownerId, filter)
  if (rows.length === 0) return <p className={styles.empty}>{emptyText(folder, filter)}</p>
  return (
    <ul className={styles.icons}>
      {rows.map((row) => {
        const count = countText(row, figures?.[row.key], figures, ownerId)
        return (
          <li key={row.key}>
            <RowLink row={row} onOpen={onOpen} className={styles.tile}>
              <RowIcon row={row} size={48} />
              <span className={styles.tileName}>{row.name}</span>
              <span className={styles.tileCount}>{count || (figures == null ? <Pending /> : '\u00a0')}</span>
            </RowLink>
          </li>
        )
      })}
    </ul>
  )
}

// ── breadcrumb, favourites, toolbar ────────────────────────────────────────

const Breadcrumb = ({ chain, onOpenAt }: { chain: ChainStep[]; onOpenAt: (index: number) => Opener }) => (
  <nav className={styles.crumbs} aria-label="Folder path">
    <ol>
      {chain.map((step, i) => (
        <li key={refKey(step.ref)}>
          {i === chain.length - 1 ? (
            <span aria-current="page">{step.label}</span>
          ) : (
            <a
              href={refHref(step.ref)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                event.preventDefault()
                onOpenAt(i - 1)(stepRow(step))
              }}
            >
              {step.label}
            </a>
          )}
        </li>
      ))}
    </ol>
  </nav>
)

const Favorites = ({ favorites, current }: { favorites: Favorite[]; current: FolderRef }) => (
  <nav className={styles.sidebar} aria-label="Favorites">
    <h2 className={styles.sidebarTitle}>Favorites</h2>
    <ul>
      <li>
        <Link href="/asset" className={styles.favorite} aria-current={current.id === ROOT ? 'page' : undefined}>
          Systems
        </Link>
      </li>
      {favorites.map((f) => (
        <li key={refKey(f.ref)}>
          <Link
            href={refHref(f.ref)}
            className={styles.favorite}
            aria-current={sameRef(f.ref, current) ? 'page' : undefined}
          >
            {f.label}
          </Link>
        </li>
      ))}
    </ul>
  </nav>
)

const VIEW_LABEL: Record<View, string> = { icons: 'Icons', list: 'List', columns: 'Columns' }

// ── the browser ────────────────────────────────────────────────────────────

type AssetBrowserProps = {
  chain: ChainStep[]
  // The folders of the chain, read by the server for the first paint.
  folders?: Seeded
  owners: Owners
  // The landing page holds the owner filter for its chart as well; elsewhere
  // the browser draws its own.
  ownerId?: string
  // Drawn by the route's loading state from the pending chain itself, so it
  // must not clear it.
  standIn?: boolean
}

export const AssetBrowser = ({
  chain: served,
  folders = {},
  owners,
  ownerId: heldOwner,
  standIn = false,
}: AssetBrowserProps) => {
  const store = useBrowserStore()
  const router = useRouter()
  const [ownOwner, setOwnOwner] = useOwnerFilter(OWNER_STORAGE_KEY, owners)
  const ownerId = heldOwner ?? ownOwner
  const [searching, setSearching] = useState(false)
  const [filter, setFilter] = useState('')
  const search = useRef<HTMLInputElement>(null)

  // A folder clicked shows at once, from the store, while its page loads; the
  // server's chain takes over when it arrives (and after a back or forward).
  const servedKey = chainKey(served)
  const chain = store.pending ?? served
  const { setPending, seed, setOwners, seedFavorites } = store
  useEffect(() => {
    if (standIn) return
    setPending(null)
    setFilter('')
  }, [servedKey, setPending, standIn])

  useEffect(() => {
    Object.values(folders).forEach(seed)
    setOwners(owners)
  }, [folders, owners, seed, setOwners])

  // A first visit gets the busiest places as favourites, to remove or keep.
  const rootFolder = folders[ROOT]
  useEffect(() => {
    if (!rootFolder) return
    seedFavorites(
      [...rootFolder.rows]
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, FAVORITES_SEEDED)
        .map((row) => ({ ref: { id: row.key }, label: row.name }))
    )
  }, [rootFolder, seedFavorites])

  // ⌘K / Ctrl+K: the search field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearching(true)
        requestAnimationFrame(() => search.current?.focus())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openAt =
    (index: number): Opener =>
    (row) => {
      if (!row.target) return
      const next = [...chain.slice(0, index + 1), { ref: row.target, label: row.name }]
      setPending(next)
      setFilter('')
      router.push(refHref(row.target))
    }

  const current = chain[chain.length - 1]
  const view = store.view
  const favorites = store.favorites ?? []
  const isFavorite = favorites.some((f) => sameRef(f.ref, current.ref))
  const parent = chain[chain.length - 2]
  const favoriteLabel = current.ref.hangar && parent ? `${parent.label} · ${current.label}` : current.label

  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setFilter('')
      setSearching(false)
    }
    if (event.key === 'Enter' && filter.trim() !== '')
      router.push(`/asset/search?q=${encodeURIComponent(filter.trim())}`)
  }

  return (
    <div className={styles.browser} data-view={view}>
      <Favorites favorites={favorites} current={current.ref} />
      <div className={styles.main}>
        <div className={styles.toolbar} role="toolbar" aria-label="Browser">
          <div className={styles.views} role="group" aria-label="View">
            {(['icons', 'list', 'columns'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className={styles.viewButton}
                aria-pressed={view === v}
                onClick={() => store.setView(v)}
              >
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          <label className={styles.control}>
            Sort
            <select
              value={store.sort.key}
              onChange={(e) => store.setSort(e.target.value as SortKey)}
              aria-label="Sort by"
            >
              {SORT_KEYS.map((key) => (
                <option key={key} value={key}>
                  {SORT_LABEL[key]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`quiet ${styles.dir}`}
              onClick={() => store.setSort(store.sort.key)}
              aria-label={store.sort.dir === 'asc' ? 'Ascending' : 'Descending'}
            >
              {store.sort.dir === 'asc' ? '▲' : '▼'}
            </button>
          </label>
          {heldOwner == null ? (
            <label className={styles.control}>
              Owner
              <OwnerSelect owners={owners} value={ownOwner} onChange={setOwnOwner} />
            </label>
          ) : null}
          <span className={styles.spacer} />
          {current.ref.id !== ROOT ? (
            <button
              type="button"
              className={`quiet ${styles.star}`}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              onClick={() => store.toggle({ ref: current.ref, label: favoriteLabel })}
            >
              {isFavorite ? '★' : '☆'}
            </button>
          ) : null}
          {searching ? (
            <input
              ref={search}
              type="search"
              className={styles.search}
              placeholder={`Filter ${current.label}`}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={onSearchKey}
              onBlur={() => filter === '' && setSearching(false)}
              aria-label="Filter this folder"
            />
          ) : (
            <button
              type="button"
              className={styles.searchButton}
              onClick={() => {
                setSearching(true)
                requestAnimationFrame(() => search.current?.focus())
              }}
            >
              Search <kbd>⌘K</kbd>
            </button>
          )}
        </div>
        {searching && filter.trim() !== '' ? (
          <p className={styles.everywhere}>
            <Link href={`/asset/search?q=${encodeURIComponent(filter.trim())}`}>
              Search all assets for “{filter.trim()}”
            </Link>
          </p>
        ) : null}

        {view !== 'columns' ? <Breadcrumb chain={chain} onOpenAt={openAt} /> : null}

        {view === 'columns' ? (
          <ColumnsView chain={chain} seeded={folders} ownerId={ownerId} filter={filter} onOpenAt={openAt} />
        ) : (
          <Suspense fallback={<SkeletonRows />}>
            <CurrentFolder
              step={current}
              seeded={folders}
              view={view}
              ownerId={ownerId}
              filter={filter}
              onOpen={openAt(chain.length - 1)}
            />
          </Suspense>
        )}
      </div>
    </div>
  )
}

const CurrentFolder = ({
  step,
  seeded,
  view,
  ownerId,
  filter,
  onOpen,
}: {
  step: ChainStep
  seeded: Seeded
  view: View
  ownerId: string
  filter: string
  onOpen: Opener
}) => {
  const folder = useFolder(step.ref, seeded)
  if (!folder) return <SkeletonRows />
  return view === 'list' ? (
    <ListView folder={folder} ownerId={ownerId} filter={filter} onOpen={onOpen} />
  ) : (
    <IconsView folder={folder} ownerId={ownerId} filter={filter} onOpen={onOpen} />
  )
}

// The route's loading state: the folder just clicked, drawn from the store
// while its page is on the way. Nothing is pending on a fresh load.
export const PendingAssetBrowser = ({ fallback }: { fallback: ReactNode }) => {
  const store = useBrowserStore()
  if (!store.pending || !store.owners) return <>{fallback}</>
  return <AssetBrowser chain={store.pending} owners={store.owners} standIn />
}
