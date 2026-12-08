import { AsyncLocalStorage } from 'node:async_hooks'

// Did a Supabase read fail inside a block of work?
//
// Most page loaders log a failed read and answer "nothing" (an empty list, a
// null row), so a page still draws when one query fails. That is wrong for a
// result that is stored and shown again later: "the database did not answer"
// would be stored as "there is nothing". So the work that builds a stored
// result runs inside withReadCheck, and the fetch that every Supabase client
// uses (timedFetch.ts) notes each request that got no good answer: a thrown
// fetch, or a status of 500 and up (a gateway time-out, a statement time-out).
// A status below 500 is an answer: no row, or a row that RLS hides.
//
// Outside withReadCheck, a note does nothing.
type Check = { failed: boolean }

const scope = new AsyncLocalStorage<Check>()

export const noteReadFailure = (): void => {
  const check = scope.getStore()
  if (check) check.failed = true
}

export const isFailedStatus = (status: number): boolean => status >= 500

export const withReadCheck = async <T>(work: () => Promise<T>): Promise<{ value: T; failed: boolean }> => {
  const check: Check = { failed: false }
  const value = await scope.run(check, work)
  return { value, failed: check.failed }
}
