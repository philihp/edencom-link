// The language ledger tool's argument handling (src/app/api/mcp/
// languageQuery.ts): which locale a tag means, and how an observation is
// answered.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseLocale, shapeObservation } from '../src/app/api/mcp/languageQuery.ts'

test('parseLocale canonicalises a tag and names its language', () => {
  assert.deepEqual(parseLocale('en'), { ok: true, locale: 'en', name: 'English' })
  assert.deepEqual(parseLocale(' PT-br '), { ok: true, locale: 'pt-BR', name: 'Brazilian Portuguese' })
  assert.deepEqual(parseLocale('zh-hant'), { ok: true, locale: 'zh-Hant', name: 'Traditional Chinese' })
})

test('parseLocale drops a Unicode extension', () => {
  const parsed = parseLocale('de-DE-u-co-phonebk')
  assert.equal(parsed.ok && parsed.locale, 'de-DE')
})

test('parseLocale refuses what is not a known language', () => {
  assert.equal(parseLocale('').ok, false)
  assert.equal(parseLocale('French').ok, false)
  assert.equal(parseLocale('xx').ok, false)
  assert.equal(parseLocale('und').ok, false)
  assert.equal(parseLocale('en_US').ok, false)
})

test('shapeObservation says whether the vote was new', () => {
  const observation = { character_id: '2112000001', locale: 'fr', observed_on: '2026-11-01', recorded: true }
  const shaped = shapeObservation(observation, 'French', 'Pierre')
  assert.equal(shaped.character_id, 2112000001)
  assert.equal(shaped.character, 'Pierre')
  assert.equal(shaped.language, 'French')
  assert.match(shaped.note, /^Recorded/)
  assert.match(shapeObservation({ ...observation, recorded: false }, 'French', null).note, /^Already recorded/)
})
