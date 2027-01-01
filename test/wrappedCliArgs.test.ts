import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { parseArgs } from 'node:util'

import { scriptArgs } from '../src/wrapped/cliArgs.ts'

const parse = (argv: string[]) =>
  parseArgs({
    args: scriptArgs(argv),
    allowPositionals: true,
    options: { 'dry-run': { type: 'boolean', default: false } },
  })

describe('scriptArgs', () => {
  it('drops the -- that pnpm run passes on, so a flag after it is still a flag', () => {
    const { values, positionals } = parse(['--', '/tmp/export', '--dry-run'])
    assert.deepEqual(positionals, ['/tmp/export'])
    assert.equal(values['dry-run'], true)
  })

  it('leaves arguments with no leading -- as they are', () => {
    const { values, positionals } = parse(['/tmp/export', '--dry-run'])
    assert.deepEqual(positionals, ['/tmp/export'])
    assert.equal(values['dry-run'], true)
  })

  it("keeps a later --, which is the caller's own", () => {
    assert.deepEqual(scriptArgs(['--', 'a', '--', '--b']), ['a', '--', '--b'])
    assert.deepEqual(scriptArgs([]), [])
  })
})
