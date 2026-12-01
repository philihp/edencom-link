// industry_material_rig (migration 20261130080258) is a copy of the vendored
// eveship.fit modifier tables, so Postgres can tell which fitted rig covers a
// job's product. It must hold exactly the pairs rigsForProduct() reads.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { chain, map, sortBy, toPairs, uniq } from 'ramda'

import { filters } from '../src/app/blueprint/[id]/filters.ts'
import { filtersForRigs } from '../src/app/blueprint/[id]/modifiers.ts'

const MIGRATION = new URL('../supabase/migrations/20261130080258_asset_value_jobs.sql', import.meta.url)

type Filter = { groupIDs: number[]; categoryIDs: number[] }

const expected = sortBy(
  String,
  uniq(
    chain(
      ([filterID, rigs]) =>
        chain((rig) => {
          const { groupIDs, categoryIDs } = (filters as Record<string, Filter>)[filterID]
          return [
            ...map((g) => `${rig},${filterID},${g},null`, groupIDs),
            ...map((c) => `${rig},${filterID},null,${c}`, categoryIDs),
          ]
        }, rigs),
      toPairs(filtersForRigs)
    )
  )
)

const insert = readFileSync(MIGRATION, 'utf8').split('insert into public.industry_material_rig')[1].split(';')[0]

const stored = sortBy(
  String,
  map(
    ([, rig, filter, group, category]) => `${rig},${filter},${group},${category}`,
    [...insert.matchAll(/\((\d+), (\d+), (\d+|null), (\d+|null)\)/g)]
  )
)

test('industry_material_rig holds every rig × filter target, once', () => {
  assert.ok(expected.length > 0)
  assert.deepEqual(stored, expected)
})
