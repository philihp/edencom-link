// The rules `pnpm run wrapped-import` applies before it writes anything: is a file of the
// export well formed, and does the evidence support the one assumption the access rules rest
// on, that GICE's account number is the forum's member number. Pure, so both are tested.
import { slugOf, type WrappedIndexFile, type WrappedPosterFile } from './doc.ts'

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** A poster file, or the reason it is not one. */
export const parsePosterFile = (name: string, json: unknown): WrappedPosterFile | string => {
  if (!isRecord(json)) return `${name}: not an object`
  const { year, slug, memberId, name: poster, place, posts, doc, ownerDoc } = json
  if (!isCount(year) || year < 2006) return `${name}: year is not a year`
  if (typeof slug !== 'string' || !SLUG.test(slug)) return `${name}: slug is not a slug`
  if (name !== `${slug}.json`) return `${name}: the file is not named for its slug (${String(slug)})`
  // Member number 0 is the archive's catch-all for guests and deleted members: nobody owns it.
  if (!isCount(memberId) || memberId === 0) return `${name}: memberId is not a member number`
  if (typeof poster !== 'string' || poster === '') return `${name}: no name`
  if (!isCount(place) || place === 0) return `${name}: place is not a place`
  if (!isCount(posts)) return `${name}: posts is not a count`
  if (!isRecord(doc) || typeof doc.skill !== 'string' || !Array.isArray(doc.perMonth)) return `${name}: no doc`
  if (!isRecord(ownerDoc) || typeof ownerDoc.skill !== 'string' || !Array.isArray(ownerDoc.quotes))
    return `${name}: no ownerDoc`
  return json as WrappedPosterFile
}

export const parseIndexFile = (json: unknown): WrappedIndexFile | string => {
  if (!isRecord(json)) return 'index.json: not an object'
  if (!isCount(json.year)) return 'index.json: year is not a year'
  if (!isRecord(json.doc) || !Array.isArray(json.doc.all) || !Array.isArray(json.doc.topOfEach))
    return 'index.json: no doc'
  return json as WrappedIndexFile
}

/** Problems that only show when the files are read together. Empty when there are none. */
export const setProblems = (index: WrappedIndexFile, posters: readonly WrappedPosterFile[]): string[] => {
  const twice = <T>(xs: readonly T[]): T[] => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))]
  const slugs = new Set(posters.map((p) => p.slug))
  return [
    ...posters
      .filter((p) => p.year !== index.year)
      .map((p) => `${p.slug}: year ${p.year} is not the index's ${index.year}`),
    ...twice(posters.map((p) => p.memberId)).map((id) => `member ${id} has two pages`),
    ...index.doc.all.filter((row) => !slugs.has(row.slug)).map((row) => `index names ${row.slug}, which has no file`),
  ]
}

// ── Identity ──────────────────────────────────────────────────────────────
// A page belongs to the account whose GICE sign-in carries the page's member number
// (gice_account.gice_id = wrapped_poster.forum_member_id). docs/gice-auth.md says GICE's `sub`
// IS the forum account id, but nothing in the repository proves it, and the failure it would
// cause is the worst one this feature has: a member opening someone else's page. So the import
// checks the claim against the accounts that exist before it loads anything: where a linked
// GICE account's number is also a page's member number, the two names should be the same
// person's. A member who changed their name disagrees honestly, so a few misses are allowed;
// numbers that mean different things disagree almost everywhere.

export type GiceRow = { gice_id: number | string; name: string | null }

export type IdentityEvidence = {
  /** Linked GICE accounts whose number is a page's member number. */
  overlap: number
  agree: number
  disagree: { memberId: number; giceName: string | null; forumName: string }[]
}

export const identityEvidence = (gice: readonly GiceRow[], posters: readonly WrappedPosterFile[]): IdentityEvidence => {
  const byMember = new Map(posters.map((p) => [p.memberId, p.name]))
  const pairs = gice.flatMap((g) => {
    const forumName = byMember.get(Number(g.gice_id))
    return forumName === undefined ? [] : [{ memberId: Number(g.gice_id), giceName: g.name, forumName }]
  })
  const same = (p: (typeof pairs)[number]) => p.giceName != null && slugOf(p.giceName) === slugOf(p.forumName)
  return { overlap: pairs.length, agree: pairs.filter(same).length, disagree: pairs.filter((p) => !same(p)) }
}

/** At least this share of the overlapping accounts must carry the page's own name. */
export const MIN_AGREEMENT = 0.8

/** Why the import must not load these pages, or null when the evidence is good. */
export const identityRefusal = (e: IdentityEvidence): string | null => {
  if (e.overlap === 0)
    return 'no linked GICE account has a page, so there is nothing to check the member numbers against'
  if (e.agree / e.overlap < MIN_AGREEMENT)
    return `only ${e.agree} of ${e.overlap} linked GICE accounts carry the name of the page with their number`
  return null
}
