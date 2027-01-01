'use client'

// The asset browser's client state (docs/asset-browser.md), held in the /asset
// layout so it outlives a navigation: moving to another folder re-renders the
// page (its heading, share button and memory come from the server), and the
// folders already read, the view, the sort and the favourites must not go with
// it. The route's loading state draws the browser from here the moment a row
// is clicked, so a folder opens at once and the server's page follows.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { Owners } from '../../ownerFilter'
import type { ChainStep } from './load'
import {
  firstDir,
  parseFavorites,
  parseSort,
  refKey,
  sortString,
  toggleFavorite,
  type Favorite,
  type Figures,
  type Folder,
  type FolderRef,
  type Sort,
  type SortKey,
} from './model'

export type View = 'icons' | 'list' | 'columns'
const VIEWS: readonly View[] = ['icons', 'list', 'columns']

const VIEW_KEY = 'assetBrowser.view'
const SORT_KEY = 'assetBrowser.sort'
const FAVORITES_KEY = 'assetBrowser.favorites'

type Store = {
  folders: Record<string, Folder>
  figures: Record<string, Figures>
  figuresFor: (ref: FolderRef) => Promise<Figures>
  folderFor: (ref: FolderRef) => Promise<Folder>
  seed: (folder: Folder) => void
  pending: ChainStep[] | null
  setPending: (chain: ChainStep[] | null) => void
  owners: Owners | null
  setOwners: (owners: Owners) => void
  view: View
  setView: (view: View) => void
  sort: Sort
  setSort: (key: SortKey) => void
  favorites: Favorite[] | null
  toggle: (favorite: Favorite) => void
  seedFavorites: (favorites: Favorite[]) => void
  expanded: string[]
  toggleExpanded: (ref: FolderRef) => void
}

const StoreContext = createContext<Store | null>(null)

export const useBrowserStore = (): Store => {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useBrowserStore outside AssetBrowserProvider')
  return store
}

const read = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage refused; the choice still holds for the visit.
  }
}

const query = (ref: FolderRef, part?: 'figures') =>
  `/api/asset/folder?id=${encodeURIComponent(ref.id)}${ref.hangar ? `&hangar=${encodeURIComponent(ref.hangar)}` : ''}${part ? `&part=${part}` : ''}`

const getJson = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return (await response.json()) as T
}

export const AssetBrowserProvider = ({ children }: { children: ReactNode }) => {
  const [folders, setFolders] = useState<Record<string, Folder>>({})
  const [figures, setFigures] = useState<Record<string, Figures>>({})
  const [pending, setPendingState] = useState<ChainStep[] | null>(null)
  const [owners, setOwners] = useState<Owners | null>(null)
  const [view, setViewState] = useState<View>('columns')
  const [sort, setSortState] = useState<Sort>({ key: 'name', dir: 'asc' })
  const [favorites, setFavorites] = useState<Favorite[] | null>(null)
  const [expanded, setExpanded] = useState<string[]>([])
  // In-flight and settled reads, one promise per folder, so a folder opened by
  // two columns at once is read once, and Suspense always sees the same
  // promise for the same figures.
  const folderReads = useRef(new Map<string, Promise<Folder>>())
  const figureReads = useRef(new Map<string, Promise<Figures>>())
  const failedReads = useRef(new Set<string>())
  const forgetFailed = (key: string) => {
    if (failedReads.current.delete(key)) folderReads.current.delete(key)
  }

  // Saved choices, applied after mount so the first frame matches the server's.
  useEffect(() => {
    const savedView = read(VIEW_KEY)
    if (savedView && VIEWS.includes(savedView as View)) setViewState(savedView as View)
    const savedSort = read(SORT_KEY)
    const parsedSort = savedSort ? parseSort(savedSort) : undefined
    if (parsedSort) setSortState(parsedSort)
    const savedFavorites = read(FAVORITES_KEY)
    // Functional, so a seed queued by the browser's own mount effect (which
    // runs first) survives when nothing was saved.
    if (savedFavorites != null) setFavorites(() => parseFavorites(savedFavorites) ?? [])
  }, [])

  // Opening a folder again reads afresh one whose read failed.
  const setPending = useCallback((chain: ChainStep[] | null) => {
    chain?.forEach((step) => forgetFailed(refKey(step.ref)))
    setPendingState(chain)
  }, [])

  const seed = useCallback((folder: Folder) => {
    const key = refKey(folder.ref)
    folderReads.current.set(key, Promise.resolve(folder))
    setFolders((prior) => (prior[key] === folder ? prior : { ...prior, [key]: folder }))
  }, [])

  const folderFor = useCallback((ref: FolderRef): Promise<Folder> => {
    const key = refKey(ref)
    const known = folderReads.current.get(key)
    if (known) return known
    // A failed read draws as an empty folder that says so. It stays put while
    // shown (forgetting it at once would read again on every render); folding
    // it or opening it again reads it afresh.
    const read = getJson<Folder>(query(ref)).then(
      (folder) => {
        setFolders((prior) => ({ ...prior, [key]: folder }))
        return folder
      },
      (): Folder => {
        failedReads.current.add(key)
        return { ref, kind: 'item', label: '', rows: [], failed: true }
      }
    )
    folderReads.current.set(key, read)
    return read
  }, [])

  const figuresFor = useCallback((ref: FolderRef): Promise<Figures> => {
    const key = refKey(ref)
    const known = figureReads.current.get(key)
    if (known) return known
    const read = getJson<Figures>(query(ref, 'figures'))
      .catch(() => ({}) as Figures)
      .then((f) => {
        setFigures((prior) => ({ ...prior, [key]: f }))
        return f
      })
    figureReads.current.set(key, read)
    return read
  }, [])

  const setView = useCallback((next: View) => {
    setViewState(next)
    write(VIEW_KEY, next)
  }, [])

  // Picking the column already sorted on flips it; a new column starts in its
  // natural direction.
  const setSort = useCallback((key: SortKey) => {
    setSortState((prior) => {
      const next: Sort =
        prior.key === key ? { key, dir: prior.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir(key) }
      write(SORT_KEY, sortString(next))
      return next
    })
  }, [])

  const toggle = useCallback((favorite: Favorite) => {
    setFavorites((prior) => {
      const next = toggleFavorite(prior ?? [], favorite)
      write(FAVORITES_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  // The first visit has no saved list: the browser offers a few busy places,
  // saved so they can be removed like any other.
  const seedFavorites = useCallback((initial: Favorite[]) => {
    if (read(FAVORITES_KEY) != null) return
    setFavorites((prior) => {
      if (prior != null) return prior
      write(FAVORITES_KEY, JSON.stringify(initial))
      return initial
    })
  }, [])

  const toggleExpanded = useCallback((ref: FolderRef) => {
    const key = refKey(ref)
    forgetFailed(key)
    setExpanded((prior) => (prior.includes(key) ? prior.filter((k) => k !== key) : [...prior, key]))
  }, [])

  const store = useMemo(
    () => ({
      folders,
      figures,
      figuresFor,
      folderFor,
      seed,
      pending,
      setPending,
      owners,
      setOwners,
      view,
      setView,
      sort,
      setSort,
      favorites,
      toggle,
      seedFavorites,
      expanded,
      toggleExpanded,
    }),
    [
      folders,
      figures,
      figuresFor,
      folderFor,
      seed,
      pending,
      owners,
      view,
      setView,
      sort,
      setSort,
      favorites,
      toggle,
      seedFavorites,
      expanded,
      toggleExpanded,
    ]
  )
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
