// Who may see a Posting Wrapped page, as one pure decision (tested in
// test/wrappedGate.test.ts). ./access.ts gathers the facts — who the viewer
// is, whose page the URL names, what the share ladder said — and this says
// what the page does with them.
//
// The rules, in the owner's words: a player sees only their own page, unless
// the page's owner shared it — publicly, by a signed link, or with a
// corporation or alliance the viewer is in. A visitor who is not signed in
// with GICE gets a link to sign in with GICE in place of anything they may
// not see.
import type { ShareAccess } from '../shareLadder.ts'

export type WrappedViewer = {
  userId: string
  // The forum member number of the GICE account linked to this session's
  // account; null for an account that never signed in with GICE.
  memberId: number | null
}

export type WrappedSubject = {
  // The page's forum member number (wrapped_poster.forum_member_id).
  memberId: number
  // The account that holds that GICE number, or null when nobody here does.
  ownerUserId: string | null
}

export type WrappedGate =
  | { kind: 'show'; as: 'owner' | ShareAccess }
  // Not signed in: offer GICE sign-in. Said for a page that exists and for one
  // that does not alike, so a guessed address confirms nothing.
  | { kind: 'sign-in' }
  // Signed in, but with no GICE account linked: offer to link one.
  | { kind: 'link-gice' }
  | { kind: 'not-found' }

// The page is the viewer's own when their GICE number IS the page's member
// number. Never by name: two members can share a name's slug, and a member can
// take a name another once had.
export const isOwner = (viewer: WrappedViewer | null, subject: WrappedSubject | null): boolean =>
  viewer?.memberId != null && subject != null && subject.memberId > 0 && viewer.memberId === subject.memberId

export const posterGate = (
  viewer: WrappedViewer | null,
  subject: WrappedSubject | null,
  // What the share ladder answered for this viewer and this page; null for no
  // share, a share not aimed at them, or a page nobody owns here.
  share: ShareAccess | null
): WrappedGate => {
  if (isOwner(viewer, subject)) return { kind: 'show', as: 'owner' }
  if (subject && subject.ownerUserId != null && share) return { kind: 'show', as: share }
  if (!viewer) return { kind: 'sign-in' }
  if (viewer.memberId == null) return { kind: 'link-gice' }
  return { kind: 'not-found' }
}

// The board-wide page names every poster with ten or more posts, so it is for
// members only: an account with a GICE sign-in behind it.
export const indexGate = (viewer: WrappedViewer | null): WrappedGate => {
  if (!viewer) return { kind: 'sign-in' }
  if (viewer.memberId == null) return { kind: 'link-gice' }
  return { kind: 'show', as: 'audience' }
}

// Only the owner reads the owner-only half of a page (the members they talk
// with, their verbatim example posts) and only the owner manages its share.
export const seesOwnerParts = (gate: WrappedGate): boolean => gate.kind === 'show' && gate.as === 'owner'
