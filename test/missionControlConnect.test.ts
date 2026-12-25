// Unit coverage for /account/connect/mission-control: only the extension's
// chromiumapp.org callback may get the token, and the answer rides in the
// fragment.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  callbackUrl,
  connectPath,
  validCallback,
  validState,
} from '../src/app/account/connect/mission-control/connect.ts'

const ID = 'abcdefghijklmnopabcdefghijklmnop'

test('validCallback: the extension callback only', () => {
  assert.equal(validCallback(`https://${ID}.chromiumapp.org/`), `https://${ID}.chromiumapp.org/`)
  assert.equal(validCallback(`https://${ID}.chromiumapp.org/edencom`), `https://${ID}.chromiumapp.org/edencom`)
  assert.equal(validCallback(`https://${ID}.chromiumapp.org`), `https://${ID}.chromiumapp.org`)
})

test('validCallback: refuses every other place', () => {
  assert.equal(validCallback(undefined), null)
  assert.equal(validCallback(''), null)
  assert.equal(validCallback(`http://${ID}.chromiumapp.org/`), null)
  assert.equal(validCallback(`https://${ID}.chromiumapp.org.evil.com/`), null)
  assert.equal(validCallback(`https://evil.com/${ID}.chromiumapp.org/`), null)
  assert.equal(validCallback(`https://x.${ID}.chromiumapp.org/`), null)
  assert.equal(validCallback('https://abcdefghijklmnopqrstuvwxyzabcdef.chromiumapp.org/'), null)
  assert.equal(validCallback(`https://${ID}.chromiumapp.org:8443/`), null)
  assert.equal(validCallback(`https://${ID}.chromiumapp.org/#token=x`), null)
  assert.equal(validCallback(`https://user@${ID}.chromiumapp.org/`), null)
})

test('validState: opaque, short, URL-safe', () => {
  assert.equal(validState(undefined), '')
  assert.equal(validState('a1-B_.~'), 'a1-B_.~')
  assert.equal(validState('a b'), null)
  assert.equal(validState('x'.repeat(201)), null)
})

test('callbackUrl: the answer goes in the fragment', () => {
  assert.equal(
    callbackUrl(`https://${ID}.chromiumapp.org/cb`, { token: 'tok', state: 's1' }),
    `https://${ID}.chromiumapp.org/cb#token=tok&state=s1`
  )
  assert.equal(
    callbackUrl(`https://${ID}.chromiumapp.org/cb?x=1`, { error: 'access_denied', state: '' }),
    `https://${ID}.chromiumapp.org/cb?x=1#error=access_denied&state=`
  )
})

test('connectPath: the page address for the login page to come back to', () => {
  assert.equal(
    connectPath(`https://${ID}.chromiumapp.org/cb`, 's1'),
    `/account/connect/mission-control?redirect_uri=https%3A%2F%2F${ID}.chromiumapp.org%2Fcb&state=s1`
  )
  assert.equal(
    connectPath(`https://${ID}.chromiumapp.org/cb`, ''),
    `/account/connect/mission-control?redirect_uri=https%3A%2F%2F${ID}.chromiumapp.org%2Fcb`
  )
})
