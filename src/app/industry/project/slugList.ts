// The slugs of an industry project (industry_project_slug): every address a
// project has had, so that an old link keeps working. The owner's page shows
// them most recently used first, then the newest first; the last in that
// order is the one an added slug pushes off once the project has SLUG_SLOTS
// (the database does the push, industry_project_slug_add). The table holds
// any number; the page draws SLUG_SLOTS slots and more rows when there are
// more.
import { ascend, descend, prop, sortWith } from 'ramda'

export const SLUG_SLOTS = 5

// A visit stamps its slug at most once in this time: "used recently" is
// enough, not every visit.
export const SLUG_USE_INTERVAL_MS = 60 * 60 * 1000

// Marks the visits that make a stored copy again (warmCopies.ts), so the page
// does not count one as a use of the slug.
export const WARM_VISIT_HEADER = 'x-edencom-warm-copy'

export type ProjectSlug = {
  slug: string
  createdAt: string
  lastUsedAt: string
}

export const orderSlugs: (slugs: readonly ProjectSlug[]) => ProjectSlug[] = sortWith<ProjectSlug>([
  descend(prop('lastUsedAt')),
  descend(prop('createdAt')),
  ascend(prop('slug')),
])

export type SlugRow = ProjectSlug & {
  // The project's address now (industry_project.slug).
  canonical: boolean
  // The slug that the next added slug pushes off.
  next: boolean
}

export type SlugSlots = {
  rows: SlugRow[]
  // Empty slots drawn under the rows, so the page shows SLUG_SLOTS in all.
  empty: number
}

export const slugSlots = (slugs: readonly ProjectSlug[], canonical: string | null): SlugSlots => {
  const ordered = orderSlugs(slugs)
  const full = ordered.length >= SLUG_SLOTS
  return {
    rows: ordered.map((s, i) => ({ ...s, canonical: s.slug === canonical, next: full && i === ordered.length - 1 })),
    empty: Math.max(0, SLUG_SLOTS - ordered.length),
  }
}

// Whether a visit should stamp the slug again: not since the interval.
export const useIsStale = (lastStamp: number | undefined, now: number): boolean =>
  lastStamp === undefined || now - lastStamp >= SLUG_USE_INTERVAL_MS

// When a slug was last used, short: "now" within the hour, then hours, then
// days, then the date.
export const usedAgo = (iso: string, now: number): string => {
  const ms = now - Date.parse(iso)
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return 'now'
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return days < 30 ? `${days} d ago` : iso.slice(0, 10)
}
