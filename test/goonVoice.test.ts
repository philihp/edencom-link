// MCP get_goon_voice's choice (src/app/api/mcp/goonVoice.ts): only a member
// of Goonswarm Federation reads the members' full text, and only when one is
// stored; everyone else reads the public file.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { GOONSWARM_ALLIANCE_ID, isGoonswarmMember, pickGoonVoice } from '../src/app/api/mcp/goonVoice.ts'

test('a member of Goonswarm Federation gets the full text', () => {
  assert.equal(pickGoonVoice([99000001, GOONSWARM_ALLIANCE_ID], 'public', 'full'), 'full')
})

test('alliance ids as strings still count (bigint over PostgREST)', () => {
  assert.equal(isGoonswarmMember([String(GOONSWARM_ALLIANCE_ID)]), true)
})

test('anyone else gets the public text', () => {
  assert.equal(pickGoonVoice([99000001], 'public', 'full'), 'public')
  assert.equal(pickGoonVoice([], 'public', 'full'), 'public')
})

test('a member with no stored full text gets the public text', () => {
  assert.equal(pickGoonVoice([GOONSWARM_ALLIANCE_ID], 'public', null), 'public')
  assert.equal(pickGoonVoice([GOONSWARM_ALLIANCE_ID], 'public', ''), 'public')
})
