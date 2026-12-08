// The failed-read check (src/utils/supabase/readCheck.ts): work that stores
// its result must know when a read got no good answer.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isFailedStatus, noteReadFailure, withReadCheck } from '../src/utils/supabase/readCheck.ts'

test('a status of 500 and up is a failed read; a status below is an answer', () => {
  assert.deepEqual([200, 206, 304, 401, 404, 406, 499].map(isFailedStatus), [
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  ])
  assert.deepEqual([500, 502, 504, 522].map(isFailedStatus), [true, true, true, true])
})

test('work with no failed read gives its value and failed: false', async () => {
  assert.deepEqual(await withReadCheck(async () => 'rows'), { value: 'rows', failed: false })
})

test('a note inside the work, after an await too, sets failed', async () => {
  const result = await withReadCheck(async () => {
    await Promise.resolve()
    await Promise.all([Promise.resolve().then(noteReadFailure), Promise.resolve()])
    return 'nothing'
  })
  assert.deepEqual(result, { value: 'nothing', failed: true })
})

test('a note outside any work does nothing, and does not reach later work', async () => {
  noteReadFailure()
  assert.deepEqual(await withReadCheck(async () => 1), { value: 1, failed: false })
})

test('two works at the same time do not share a note', async () => {
  const [bad, good] = await Promise.all([
    withReadCheck(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      noteReadFailure()
      return 'bad'
    }),
    withReadCheck(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return 'good'
    }),
  ])
  assert.deepEqual([bad.failed, good.failed], [true, false])
})

test('work that throws still throws', async () => {
  await assert.rejects(
    withReadCheck(async () => {
      throw new Error('no answer')
    }),
    /no answer/
  )
})
