// The slug of an industry project (src/app/industry/project/slug.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import { isSlug, parseSlug, projectPath, SLUG_MAX, slugOf } from '../src/app/industry/project/slug.ts'

test('slugOf makes a slug from a name', () => {
  assert.equal(slugOf('X1 Sotiyo'), 'x1-sotiyo')
  assert.equal(slugOf('  Keepstar #2 — for C-J6MT!  '), 'keepstar-2-for-c-j6mt')
  assert.equal(slugOf('Café Avatar'), 'cafe-avatar')
  assert.equal(slugOf('!!!'), '')
})

test('slugOf keeps to the length and never ends in a dash', () => {
  const long = slugOf(`${'a'.repeat(SLUG_MAX - 1)} b`)
  assert.equal(long.length <= SLUG_MAX, true)
  assert.equal(long.endsWith('-'), false)
  assert.equal(isSlug(long), true)
})

test('slugOf never gives the shape of a uuid', () => {
  const made = slugOf('3329e738-aaaa-bbbb-cccc-0123456789ab')
  assert.equal(isSlug(made), true)
  assert.equal(made, '3329e738-aaaa-bbbb-cccc-0123456789ab-p')
})

test('isSlug takes the rules of the database check', () => {
  assert.equal(isSlug('x1-sotiyo'), true)
  assert.equal(isSlug('X1-sotiyo'), false)
  assert.equal(isSlug('x1--sotiyo'), false)
  assert.equal(isSlug('-x1'), false)
  assert.equal(isSlug(''), false)
  assert.equal(isSlug('a'.repeat(SLUG_MAX + 1)), false)
  assert.equal(isSlug('167fa36d-5fb1-4bf0-bdc3-847818971649'), false)
})

test('parseSlug: empty is no slug, text is made a slug, nothing usable is undefined', () => {
  assert.equal(parseSlug('  '), null)
  assert.equal(parseSlug(undefined), null)
  assert.equal(parseSlug('My Keepstar'), 'my-keepstar')
  assert.equal(parseSlug('???'), undefined)
})

test('projectPath takes the slug before the id', () => {
  assert.equal(projectPath({ id: 'abc', slug: 'x1-sotiyo' }), '/industry/project/x1-sotiyo')
  assert.equal(projectPath({ id: 'abc', slug: null }), '/industry/project/abc')
})
