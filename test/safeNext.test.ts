import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { safeNextPath } from '../src/app/account/lib/safeNext.ts'

describe('safeNextPath', () => {
  it('keeps a path on this site, with its query', () => {
    assert.equal(safeNextPath('/2026wrapped'), '/2026wrapped')
    assert.equal(safeNextPath('/2026wrapped/sir-cuddles'), '/2026wrapped/sir-cuddles')
    assert.equal(safeNextPath('/asset?owner=1'), '/asset?owner=1')
  })

  it('refuses anything a browser could read as another site', () => {
    for (const next of [
      'https://evil.example/',
      '//evil.example/',
      '/\\evil.example/',
      '\\\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      'javascript:alert(1)',
      '2026wrapped',
      '',
    ])
      assert.equal(safeNextPath(next), undefined, JSON.stringify(next))
  })

  it('refuses nothing-at-all and an oversized path', () => {
    assert.equal(safeNextPath(undefined), undefined)
    assert.equal(safeNextPath(null), undefined)
    assert.equal(safeNextPath(`/${'a'.repeat(600)}`), undefined)
  })

  it('drops a fragment and normalises dot segments', () => {
    assert.equal(safeNextPath('/2026wrapped#top'), '/2026wrapped')
    assert.equal(safeNextPath('/a/../2026wrapped'), '/2026wrapped')
  })
})
