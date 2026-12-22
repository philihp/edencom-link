import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type CatalogEntry,
  planRefresh,
  type RefreshContext,
  refreshableJobs,
} from '../src/app/api/mcp/refreshQuery.ts'

const catalog: CatalogEntry[] = [
  { job: 'character-assets', section: 'character', kickable: 'always' },
  { job: 'character-industry-jobs', section: 'character', kickable: 'always' },
  { job: 'corp-industry-jobs', section: 'corporation', kickable: 'always' },
  { job: 'corp-freelance-jobs', section: 'corporation', kickable: 'project' },
  { job: 'corp-blueprints', section: 'corporation', kickable: 'never' },
  { job: 'industry-systems', section: 'universe', kickable: 'chancellor' },
]

const ctx = (over: Partial<RefreshContext> = {}): RefreshContext => ({
  catalog,
  registrations: [
    { id: 'b', name: 'Bravo', corporationId: 100 },
    { id: 'a', name: 'Alpha', corporationId: 100 },
    { id: 'c', name: 'Charlie', corporationId: 200 },
    { id: 'd', name: 'Delta', corporationId: null },
  ],
  chancellor: false,
  openProjectCorporations: new Set([200]),
  ...over,
})

const refused = (args: { job: string; character?: string }, over?: Partial<RefreshContext>): string => {
  const result = planRefresh(args, ctx(over))
  assert.equal(result.ok, false)
  return result.ok ? '' : result.message
}

const run = (args: { job: string; character?: string }, over?: Partial<RefreshContext>) => {
  const result = planRefresh(args, ctx(over))
  assert.ok(result.ok, result.ok ? '' : result.message)
  return result.run
}

test('a caller can name every job with a button, never a cron-only one', () => {
  assert.deepEqual(refreshableJobs(catalog), [
    'character-assets',
    'character-industry-jobs',
    'corp-industry-jobs',
    'corp-freelance-jobs',
    'industry-systems',
  ])
})

test('a character job runs for the one named character, matched by exact name with case ignored', () => {
  const r = run({ job: 'character-industry-jobs', character: ' charlie ' })
  assert.deepEqual([r.registrationId, r.characterName], ['c', 'Charlie'])
})

test('a character or corporation job with no character is refused, and lists the characters', () => {
  assert.match(refused({ job: 'character-assets' }), /Name the one character.*Alpha, Bravo, Charlie, Delta/)
  assert.match(refused({ job: 'corp-industry-jobs', character: '  ' }), /Name the one character/)
})

test('a name that is not one of the caller characters is refused', () => {
  assert.match(refused({ job: 'character-assets', character: 'Zulu' }), /Not a character of yours: Zulu/)
})

test('a corporation job runs for the corporation of the named character', () => {
  const r = run({ job: 'corp-industry-jobs', character: 'Bravo' })
  assert.deepEqual([r.registrationId, r.corporationId], ['b', 100])
  assert.match(refused({ job: 'corp-industry-jobs', character: 'Delta' }), /not known yet/)
})

test('the freelance jobs run only for a corporation with an open project', () => {
  assert.equal(run({ job: 'corp-freelance-jobs', character: 'Charlie' }).corporationId, 200)
  assert.match(refused({ job: 'corp-freelance-jobs', character: 'Alpha' }), /open industry project/)
})

test('a shared job takes no character and runs only for an admin', () => {
  assert.match(refused({ job: 'industry-systems' }), /only an admin/)
  assert.match(refused({ job: 'industry-systems', character: 'Alpha' }, { chancellor: true }), /name no character/)
  assert.deepEqual(run({ job: 'industry-systems' }, { chancellor: true }), {
    job: 'industry-systems',
    section: 'universe',
    registrationId: null,
    characterName: null,
    corporationId: null,
  })
})

test('a cron-only job and an unknown job are refused', () => {
  assert.match(refused({ job: 'corp-blueprints', character: 'Alpha' }), /cannot be refreshed on demand/)
  assert.match(refused({ job: 'corp-nope', character: 'Alpha' }), /cannot be refreshed on demand/)
})
