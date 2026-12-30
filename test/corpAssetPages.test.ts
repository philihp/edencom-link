// The pure half of the corp-assets stream (src/jobs/corpAssetPages.js,
// docs/corp-assets-stream.md): one page at a time, in order; the staged rows and
// their place in the listing; and the structure rigs, which the job picks from
// the pages as they pass.
import assert from 'node:assert/strict'
import test from 'node:test'

import { reduce } from 'ramda'

import { foldPages, rigRows, sightRigs, stageRows } from '../src/jobs/corpAssetPages.js'

type Step = (acc: string[], rows: string[]) => Promise<string[]>

const pagesOf = (pages: (string[] | null)[], log: string[]) => async (page: number) => {
  log.push(`fetch ${page}`)
  const rows = pages[page - 1]
  if (rows === undefined) throw new Error(`no page ${page}`)
  return [rows, String(pages.length)]
}

test('foldPages stores each page before it asks for the next', async () => {
  const log: string[] = []
  const step: Step = async (acc, rows) => {
    await Promise.resolve()
    log.push(`store ${rows.join('')}`)
    return [...acc, ...rows]
  }
  assert.deepEqual(await foldPages(step, [], pagesOf([['a', 'b'], ['c'], ['d']], log)), ['a', 'b', 'c', 'd'])
  assert.deepEqual(log, ['fetch 1', 'store ab', 'fetch 2', 'store c', 'fetch 3', 'store d'])
})

test('foldPages reads one page when ESI sends no x-pages header, and a null page as empty', async () => {
  const step: Step = async (acc, rows) => [...acc, ...rows]
  assert.deepEqual(await foldPages(step, [], async () => [['a'], null]), ['a'])
  assert.deepEqual(await foldPages(step, [], pagesOf([['a'], null, ['b']], [])), ['a', 'b'])
})

test('foldPages stops at the first page that fails', async () => {
  const log: string[] = []
  const fetchPage = async (page: number) => {
    log.push(`fetch ${page}`)
    if (page === 2) throw new Error('502')
    return [['a'], '3']
  }
  await assert.rejects(foldPages((async (acc) => acc) as Step, [], fetchPage), /502/)
  assert.deepEqual(log, ['fetch 1', 'fetch 2'])
})

test('stageRows numbers the rows on from the offset and fills what ESI leaves out', () => {
  assert.deepEqual(
    stageRows('run', 1000, [
      { item_id: 7, type_id: 34 },
      { item_id: 8, type_id: 35, quantity: 0, is_blueprint_copy: true },
    ]),
    [
      {
        run_id: 'run',
        seq: 1000,
        item_id: 7,
        type_id: 34,
        location_id: null,
        location_flag: null,
        location_type: null,
        quantity: null,
        is_singleton: null,
        is_blueprint_copy: false,
      },
      {
        run_id: 'run',
        seq: 1001,
        item_id: 8,
        type_id: 35,
        location_id: null,
        location_flag: null,
        location_type: null,
        quantity: 0,
        is_singleton: null,
        is_blueprint_copy: true,
      },
    ]
  )
})

const OURS = 1030000000001
const THEIRS = 1030000000002
const at = (item_id: number, location_flag: string, type_id = 37180, location_id = OURS) => ({
  item_id,
  location_flag,
  type_id,
  location_id,
})
const rigsOf = (...pages: object[][]) =>
  rigRows(
    98001,
    'now',
    reduce((rigs, page) => sightRigs(new Set([OURS]), rigs, page), [] as object[], pages)
  )
const row = (location_flag: string, type_id: number) => ({
  structure_id: OURS,
  location_flag,
  type_id,
  corporation_id: 98001,
  updated_at: 'now',
})

test('only the rigs of our own structures are kept, from any page', () => {
  assert.deepEqual(
    rigsOf([at(1, 'RigSlot0'), at(2, 'ServiceSlot0'), at(3, 'RigSlot0', 37180, THEIRS)], [at(4, 'RigSlot1', 37181)]),
    [row('RigSlot0', 37180), row('RigSlot1', 37181)]
  )
})

test('the later sighting of an item wins, also when it is not a rig any more', () => {
  assert.deepEqual(rigsOf([at(1, 'RigSlot0')], [at(1, 'RigSlot2')]), [row('RigSlot2', 37180)])
  assert.deepEqual(rigsOf([at(1, 'RigSlot0')], [at(1, 'CorpSAG1')]), [])
  assert.deepEqual(rigsOf([at(1, 'RigSlot0'), at(1, 'CorpSAG1')]), [])
})

test('two rigs seen in one slot give one row, the later', () => {
  assert.deepEqual(rigsOf([at(1, 'RigSlot0', 37180)], [at(2, 'RigSlot0', 37181)]), [row('RigSlot0', 37181)])
})
