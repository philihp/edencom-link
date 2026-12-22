import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type CatalogEntry,
  MAX_RUNS,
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

const plan = (args: { jobs: string[]; characters?: string[] }, over?: Partial<RefreshContext>) => {
  const result = planRefresh(args, ctx(over))
  assert.ok(result.ok, result.ok ? '' : result.message)
  return result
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

test('a character job runs once for each character, all of them by default', () => {
  const { runs } = plan({ jobs: ['character-industry-jobs'] })
  assert.deepEqual(
    runs.map((r) => r.registrationId),
    ['a', 'b', 'c', 'd']
  )
})

test('named characters match by exact name, case ignored', () => {
  const { runs } = plan({ jobs: ['character-assets'], characters: ['charlie', ' ALPHA '] })
  assert.deepEqual(
    runs.map((r) => r.characterName),
    ['Alpha', 'Charlie']
  )
})

test('a name that is not one of the caller characters refuses the call', () => {
  const result = planRefresh({ jobs: ['character-assets'], characters: ['Zulu'] }, ctx())
  assert.equal(result.ok, false)
  assert.match(result.ok ? '' : result.message, /Not a character of yours: Zulu/)
})

test('a corporation job runs once for each corporation, named by its first character', () => {
  const { runs, refused } = plan({ jobs: ['corp-industry-jobs'] })
  assert.deepEqual(
    runs.map((r) => [r.characterName, r.corporationId]),
    [
      ['Alpha', 100],
      ['Charlie', 200],
    ]
  )
  assert.deepEqual(
    refused.map((r) => r.character),
    ['Delta']
  )
})

test('the freelance jobs run only for a corporation with an open project', () => {
  const { runs, refused } = plan({ jobs: ['corp-freelance-jobs'] })
  assert.deepEqual(
    runs.map((r) => r.corporationId),
    [200]
  )
  assert.ok(refused.some((r) => r.character === 'Alpha' && /open industry project/.test(r.reason)))
})

test('a shared job runs once for an admin and is refused for everyone else', () => {
  assert.deepEqual(plan({ jobs: ['industry-systems'] }).runs, [])
  assert.equal(plan({ jobs: ['industry-systems'] }).refused.length, 1)
  const { runs } = plan({ jobs: ['industry-systems'] }, { chancellor: true })
  assert.deepEqual(runs, [
    { job: 'industry-systems', section: 'universe', registrationId: null, characterName: null, corporationId: null },
  ])
})

test('a cron-only job is refused, and an unknown job refuses the call', () => {
  assert.equal(plan({ jobs: ['corp-blueprints'] }).refused[0].reason, 'runs only on its schedule')
  const result = planRefresh({ jobs: ['corp-nope'] }, ctx())
  assert.equal(result.ok, false)
})

test('a job named twice runs once', () => {
  assert.equal(plan({ jobs: ['character-assets', 'character-assets'] }).runs.length, 4)
})

test('a call over the cap starts nothing', () => {
  const registrations = Array.from({ length: MAX_RUNS }, (_, i) => ({
    id: `r${i}`,
    name: `Pilot ${i}`,
    corporationId: 1,
  }))
  const result = planRefresh({ jobs: ['character-assets', 'character-industry-jobs'] }, ctx({ registrations }))
  assert.equal(result.ok, false)
  assert.match(result.ok ? '' : result.message, /at most/)
})
