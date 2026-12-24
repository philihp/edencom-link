// MCP get_goon_voice's choice (src/app/api/mcp/goonVoice.ts): only a member
// of Goonswarm Federation reads the members' full text, and only when one is
// stored; everyone else reads the public file.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  chapterDocName,
  chapterNames,
  chapterReply,
  GOONSWARM_ALLIANCE_ID,
  isGoonswarmMember,
  pickGoonVoice,
} from '../src/app/api/mcp/goonVoice.ts'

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

test('a chapter name maps to its private_doc row, case and spaces forgiven', () => {
  assert.equal(chapterDocName('chapter-one'), 'goon-voice-lore-chapter-one')
  assert.equal(chapterDocName('  Chapter-One '), 'goon-voice-lore-chapter-one')
})

test('an argument that cannot be a chapter name maps to no row', () => {
  assert.equal(chapterDocName(''), null)
  assert.equal(chapterDocName('chapter one'), null)
  assert.equal(chapterDocName('%'), null)
  assert.equal(chapterDocName('../goon-voice'), null)
  assert.equal(chapterDocName('a'.repeat(65)), null)
})

test('the chapters on offer are the stored lore rows, sorted, and never the main text', () => {
  assert.deepEqual(chapterNames(['goon-voice-lore-beta', 'goon-voice', 'other-doc', 'goon-voice-lore-alpha']), [
    'alpha',
    'beta',
  ])
})

test('a stored chapter is served under a line that points back at the hard rules', () => {
  const reply = chapterReply('Alpha', 'the body', [])
  assert.match(reply, /^Lore chapter "alpha"/)
  assert.match(reply, /hard rules/)
  assert.ok(reply.endsWith('the body'))
})

test('an unknown chapter answers with the chapters that exist', () => {
  assert.match(chapterReply('nope', null, ['alpha', 'beta']), /no lore chapter named "nope".*alpha, beta/)
  assert.match(chapterReply('nope', null, []), /No lore chapters are stored/)
})
