import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pruneCache } from './pruneCache'

describe('pruneCache', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-prune-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('deletes unkept files with the extension and their leftovers, nothing else', () => {
    for (const name of ['keep.ics', 'old.ics', 'old.ics.tmp', 'keep.ics.tmp', 'notes.txt']) {
      writeFileSync(join(dir, name), '')
    }

    pruneCache(dir, '.ics', ['keep.ics'])

    expect(readdirSync(dir).sort()).toEqual(['keep.ics', 'keep.ics.tmp', 'notes.txt'])
  })

  it('accepts a missing directory or a file in its place', () => {
    expect(() => pruneCache(join(dir, 'missing'), '.ics', [])).not.toThrow()
    writeFileSync(join(dir, 'file'), '')
    expect(() => pruneCache(join(dir, 'file'), '.ics', [])).not.toThrow()
  })
})
