import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cellKickable } from '../src/app/jobs/kickable.ts'

test('a job that is always kickable has its button with or without a project', () => {
  assert.equal(cellKickable('always', false), true)
  assert.equal(cellKickable('always', true), true)
})

test('a project job has its button only for a corporation with an open project', () => {
  assert.equal(cellKickable('project', true), true)
  assert.equal(cellKickable('project', false), false)
})

test('a Chancellor job and a cron-only job have no button in the matrix', () => {
  assert.equal(cellKickable('chancellor', true), false)
  assert.equal(cellKickable('never', true), false)
})
