import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  indexGate,
  isOwner,
  posterGate,
  seesOwnerParts,
  type WrappedSubject,
  type WrappedViewer,
} from '../src/app/2026wrapped/gate.ts'

// One member (forum member 1001, a made-up number) owns the page. Everyone else is someone
// else: what the share ladder answered for them is the third argument, since
// corp and alliance membership is Postgres's to decide
// (test/sql/wrapped_share.sql covers that half).
const page: WrappedSubject = { memberId: 1001, ownerUserId: 'user-cuddles' }
const owner: WrappedViewer = { userId: 'user-cuddles', memberId: 1001 }
const otherMember: WrappedViewer = { userId: 'user-other', memberId: 1002 }
const corpMate: WrappedViewer = { userId: 'user-corp', memberId: 4001 }
const allianceMate: WrappedViewer = { userId: 'user-alliance', memberId: 4002 }
const emailOnly: WrappedViewer = { userId: 'user-email', memberId: null }

describe('posterGate', () => {
  it('shows the owner their own page, with no share at all', () => {
    assert.deepEqual(posterGate(owner, page, null), { kind: 'show', as: 'owner' })
  })

  it('answers another member with a 404 when the page is not shared with them', () => {
    assert.deepEqual(posterGate(otherMember, page, null), { kind: 'not-found' })
  })

  it('shows a corp mate the page when the owner shared it with the corporation', () => {
    assert.deepEqual(posterGate(corpMate, page, 'audience'), { kind: 'show', as: 'audience' })
    assert.deepEqual(posterGate(corpMate, page, null), { kind: 'not-found' })
  })

  it('shows an alliance mate the page when the owner shared it with the alliance', () => {
    assert.deepEqual(posterGate(allianceMate, page, 'audience'), { kind: 'show', as: 'audience' })
    assert.deepEqual(posterGate(allianceMate, page, null), { kind: 'not-found' })
  })

  it('shows a share-link holder the page, signed in or not', () => {
    assert.deepEqual(posterGate(null, page, 'link'), { kind: 'show', as: 'link' })
    assert.deepEqual(posterGate(otherMember, page, 'link'), { kind: 'show', as: 'link' })
    assert.deepEqual(posterGate(emailOnly, page, 'link'), { kind: 'show', as: 'link' })
  })

  it('shows an anonymous visitor a public page, and otherwise the GICE sign-in link', () => {
    assert.deepEqual(posterGate(null, page, 'public'), { kind: 'show', as: 'public' })
    assert.deepEqual(posterGate(null, page, null), { kind: 'sign-in' })
  })

  it('says the same to an anonymous visitor for a page that does not exist', () => {
    assert.deepEqual(posterGate(null, null, null), posterGate(null, page, null))
  })

  it('offers to link GICE to a signed-in account that has none', () => {
    assert.deepEqual(posterGate(emailOnly, page, null), { kind: 'link-gice' })
    assert.deepEqual(posterGate(emailOnly, null, null), { kind: 'link-gice' })
  })

  it('answers a member with a 404 for a page that does not exist', () => {
    assert.deepEqual(posterGate(otherMember, null, null), { kind: 'not-found' })
  })

  it('opens no page through a share when nobody here owns it', () => {
    // The ladder can only answer for a page with an owner; a stray answer must
    // still open nothing.
    const unowned: WrappedSubject = { memberId: 1001, ownerUserId: null }
    assert.deepEqual(posterGate(otherMember, unowned, 'public'), { kind: 'not-found' })
    assert.deepEqual(posterGate(null, unowned, 'public'), { kind: 'sign-in' })
  })

  it('still shows a member their page before their account is matched as its owner', () => {
    // The GICE number on the session is what decides, not the lookup of the owner.
    assert.deepEqual(posterGate(owner, { memberId: 1001, ownerUserId: null }, null), { kind: 'show', as: 'owner' })
  })
})

describe('isOwner', () => {
  it('is the GICE number, never the account', () => {
    assert.equal(isOwner(owner, page), true)
    // Same account id, different member number: not the owner.
    assert.equal(isOwner({ userId: 'user-cuddles', memberId: 9 }, page), false)
    assert.equal(isOwner(emailOnly, page), false)
    assert.equal(isOwner(null, page), false)
    assert.equal(isOwner(owner, null), false)
  })

  it('never matches member number 0, the archive’s guests and deleted members', () => {
    assert.equal(isOwner({ userId: 'u', memberId: 0 }, { memberId: 0, ownerUserId: null }), false)
  })
})

describe('seesOwnerParts', () => {
  it('is true for the owner only', () => {
    assert.equal(seesOwnerParts(posterGate(owner, page, null)), true)
    for (const share of ['public', 'link', 'audience'] as const)
      assert.equal(seesOwnerParts(posterGate(corpMate, page, share)), false)
    assert.equal(seesOwnerParts(posterGate(null, page, null)), false)
  })
})

describe('indexGate', () => {
  it('shows the board-wide page to members only', () => {
    assert.equal(indexGate(owner).kind, 'show')
    assert.equal(indexGate(otherMember).kind, 'show')
    assert.deepEqual(indexGate(emailOnly), { kind: 'link-gice' })
    assert.deepEqual(indexGate(null), { kind: 'sign-in' })
  })
})
