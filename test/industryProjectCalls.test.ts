// Calls and build checks of an industry project
// (src/app/industry/project/calls.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildUnitsByCall,
  callShares,
  maxCall,
  needCallState,
  notAccepted,
  overallCallShares,
  parseCallQuantity,
  type CallFact,
  type NeedCall,
} from '../src/app/industry/project/calls.ts'

const call = (claimantId: number, quantity: number, build = 0, delivered = 0): NeedCall => ({
  claimantId,
  name: `P${claimantId}`,
  quantity,
  delivered,
  build,
})

test("the owner's example: 79 needed, A locks 50, then C's build pushes B and D out", () => {
  const before = needCallState(79, 0, [call(1, 50, 50), call(2, 29), call(3, 29), call(4, 29)])
  assert.equal(before.open, 29)
  assert.deepEqual(
    before.calls.map((c) => [c.locked, c.tentative, c.pushedOut]),
    [
      [50, 0, false],
      [0, 29, false],
      [0, 29, false],
      [0, 29, false],
    ]
  )
  const after = needCallState(79, 0, [call(1, 50, 50), call(2, 29), call(3, 29, 29), call(4, 29)])
  assert.equal(after.open, 0)
  assert.deepEqual(
    after.calls.map((c) => c.pushedOut),
    [false, true, false, true]
  )
  assert.equal(after.overBuilt, 0)
})

test('a delivery by an outsider lowers what is open and pushes a call with no build out', () => {
  // 79 needed, an outsider delivered 60; A called 50 with nothing in build.
  const state = needCallState(79, 60, [call(1, 50)])
  assert.equal(state.open, 19)
  assert.equal(state.calls[0].pushedOut, true)
})

test('a delivery of the caller comes off the locked part, then off the tentative part', () => {
  const state = needCallState(100, 30, [call(1, 50, 40, 30)])
  assert.deepEqual([state.calls[0].locked, state.calls[0].tentative], [10, 10])
  assert.equal(state.open, 60)
  // What they delivered, their own locked part, and what is open.
  assert.equal(maxCall(state, 1, 30), 100)
  assert.equal(maxCall(state, 2, 0), 60)
})

test('builds together are more than the need: open is 0, over-built by the rest, the bar shows full', () => {
  const state = needCallState(79, 0, [call(1, 50, 50), call(2, 50, 50)])
  assert.equal(state.open, 0)
  assert.equal(state.overBuilt, 21)
  const shares = callShares(state, { inBuild: 79, called: 0 })
  assert.equal(shares[0].inBuild + shares[1].inBuild, 79)
  assert.equal(shares[0].inBuild, shares[1].inBuild)
})

test('the parts by claimant over every need, weighted', () => {
  const a = callShares(needCallState(10, 0, [call(1, 4, 4), call(2, 3)]), { inBuild: 4, called: 3 })
  const b = callShares(needCallState(10, 0, [call(1, 2)]), { inBuild: 0, called: 2 })
  assert.deepEqual(
    overallCallShares([
      { shares: a, weight: 100 },
      { shares: b, weight: 10 },
    ]).map((s) => [s.claimantId, s.inBuild, s.called]),
    [
      [1, 400, 20],
      [2, 0, 300],
    ]
  )
})

const fact = (id: string, account: string, quantity: number, createdAt: string, typeId = 100): CallFact => ({
  id,
  account,
  typeId,
  quantity,
  createdAt,
})

test('a build job counts once: for the installer with a call, else for the first directing caller', () => {
  const calls = [fact('a', 'A', 50, '2026-01-02'), fact('b', 'B', 50, '2026-01-01')]
  // B installed it in A's altcorp: B has a call, so it is B's.
  assert.deepEqual(buildUnitsByCall(calls, [{ jobId: 1, typeId: 100, units: 20, installer: 'B', directors: ['A'] }]), {
    a: 0,
    b: 20,
  })
  // The installer has no call (or no account): the directing account's.
  assert.deepEqual(buildUnitsByCall(calls, [{ jobId: 1, typeId: 100, units: 20, installer: 'C', directors: ['A'] }]), {
    a: 20,
    b: 0,
  })
  // Two directing accounts: the one whose call was made first.
  assert.deepEqual(
    buildUnitsByCall(calls, [{ jobId: 1, typeId: 100, units: 20, installer: null, directors: ['A', 'B'] }]),
    { a: 0, b: 20 }
  )
  // A job of another type, and a job of nobody with a call, count for no call.
  assert.deepEqual(
    buildUnitsByCall(calls, [
      { jobId: 1, typeId: 101, units: 20, installer: 'A', directors: [] },
      { jobId: 2, typeId: 100, units: 20, installer: 'Z', directors: [] },
    ]),
    { a: 0, b: 0 }
  )
})

test("an account's build goes to its calls in the order they were made, each up to its quantity", () => {
  const calls = [fact('later', 'A', 30, '2026-01-02'), fact('first', 'A', 25, '2026-01-01')]
  assert.deepEqual(
    buildUnitsByCall(calls, [
      { jobId: 1, typeId: 100, units: 20, installer: 'A', directors: [] },
      { jobId: 2, typeId: 100, units: 20, installer: 'A', directors: [] },
    ]),
    { first: 25, later: 15 }
  )
})

test('a quantity is a whole number above zero', () => {
  assert.equal(parseCallQuantity('29'), 29)
  assert.equal(parseCallQuantity(' 7 '), 7)
  assert.equal(parseCallQuantity('0'), null)
  assert.equal(parseCallQuantity('-3'), null)
  assert.equal(parseCallQuantity('2.5'), null)
  assert.equal(parseCallQuantity(undefined), null)
})

test('the notice under a job no character of the viewer accepted: full only at the limit', () => {
  assert.equal(
    notAccepted({ signedUp: 3, limit: null }),
    'None of your characters accepted this job. Accept it in game.'
  )
  assert.equal(notAccepted({ signedUp: 4, limit: 5 }), 'None of your characters accepted this job. Accept it in game.')
  assert.equal(
    notAccepted({ signedUp: 5, limit: 5 }),
    'None of your characters accepted this job, and it is full in game.'
  )
})
