// Sign in with Bluesky (docs/atproto-auth.md): what the login box accepts, and
// the placeholder address an account made through Bluesky signs in under.
import assert from 'node:assert/strict'
import test from 'node:test'

import { atprotoEmail, authorizeInput, DEFAULT_ENTRYWAY, handleAndPds } from '../src/app/account/atproto/identity.ts'

test('an empty box starts at the Bluesky entryway and its account picker', () => {
  assert.equal(authorizeInput(''), DEFAULT_ENTRYWAY)
  assert.equal(authorizeInput('   '), DEFAULT_ENTRYWAY)
  assert.equal(authorizeInput(null), DEFAULT_ENTRYWAY)
})

test('a handle is trimmed, lower-cased and loses a pasted @', () => {
  assert.equal(authorizeInput(' @Philihp.BSKY.social '), 'philihp.bsky.social')
  assert.equal(authorizeInput('example.com'), 'example.com')
})

test('a bare name is taken to be on bsky.social', () => {
  assert.equal(authorizeInput('philihp'), 'philihp.bsky.social')
})

test('a DID passes as it is', () => {
  assert.equal(authorizeInput('did:plc:abcdefghijklmnopqrstuvwx'), 'did:plc:abcdefghijklmnopqrstuvwx')
  assert.equal(authorizeInput('did:web:example.com'), 'did:web:example.com')
})

test('a PDS URL is cut to its https origin', () => {
  assert.equal(authorizeInput('https://pds.example.com/some/path'), 'https://pds.example.com')
})

test('anything else is refused', () => {
  assert.equal(authorizeInput('http://pds.example.com'), null)
  assert.equal(authorizeInput('https://user:pw@pds.example.com'), null)
  assert.equal(authorizeInput('not a handle'), null)
  assert.equal(authorizeInput('-bad-.example.com'), null)
  assert.equal(authorizeInput('example.123'), null)
})

test('a did:plc address carries the identifier itself', () => {
  assert.equal(atprotoEmail('did:plc:abcdefghijklmnopqrstuvwx', 'sso.test'), 'bsky-abcdefghijklmnopqrstuvwx@sso.test')
})

test('a did:web address is a stable hash, distinct per DID', () => {
  const a = atprotoEmail('did:web:example.com', 'sso.test')
  assert.match(a, /^bsky-[0-9a-f]{32}@sso\.test$/)
  assert.equal(a, atprotoEmail('did:web:example.com', 'sso.test'))
  assert.notEqual(a, atprotoEmail('did:web:example.org', 'sso.test'))
})

test('describeRepo gives the handle and the PDS endpoint', () => {
  const body = {
    handle: 'philihp.bsky.social',
    didDoc: {
      service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://x.host.bsky.network' }],
    },
  }
  assert.deepEqual(handleAndPds(body), { handle: 'philihp.bsky.social', pdsUrl: 'https://x.host.bsky.network' })
})

test('an invalid handle or a missing body gives nulls', () => {
  assert.deepEqual(handleAndPds({ handle: 'handle.invalid' }), { handle: null, pdsUrl: null })
  assert.deepEqual(handleAndPds(null), { handle: null, pdsUrl: null })
})
