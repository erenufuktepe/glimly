import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readUpdateStatus, updateNote } from './status'

const HOUR = 3_600_000
const NOW = new Date('2026-12-27T12:00:00Z')

describe('readUpdateStatus', () => {
  let cache: string

  beforeEach(() => {
    cache = mkdtempSync(join(tmpdir(), 'glimly-status-'))
  })

  afterEach(() => rmSync(cache, { recursive: true, force: true }))

  const write = (text: string) => {
    mkdirSync(join(cache, 'update'), { recursive: true })
    writeFileSync(join(cache, 'update', 'status.json'), text)
  }

  it('reads the last rollback', () => {
    write(JSON.stringify({ rolledBack: '1.4.0', at: '2026-12-27T03:10:00Z' }))

    expect(readUpdateStatus(cache)).toEqual({ rolledBack: '1.4.0', at: '2026-12-27T03:10:00Z' })
  })

  it('is empty without a status file', () => {
    expect(readUpdateStatus(cache)).toEqual({ rolledBack: null, at: null })
  })

  it.each([['not json'], ['[]'], ['{"rolledBack": 3, "at": "2026-12-27T03:10:00Z"}'], ['{"at": "soon"}']])(
    'is empty for a status file it cannot read: %s',
    (text) => {
      write(text)

      expect(readUpdateStatus(cache)).toEqual({ rolledBack: null, at: null })
    },
  )
})

describe('updateNote', () => {
  const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString()

  it('names a release rolled back 2 h ago', () => {
    expect(updateNote({ rolledBack: '1.4.0', at: ago(2) }, NOW)).toBe(
      'Update 1.4.0 failed and was rolled back',
    )
  })

  it('says nothing 25 h later', () => {
    expect(updateNote({ rolledBack: '1.4.0', at: ago(25) }, NOW)).toBeNull()
  })

  it('says nothing without a rollback', () => {
    expect(updateNote({ rolledBack: null, at: null }, NOW)).toBeNull()
    expect(updateNote({ rolledBack: null, at: ago(1) }, NOW)).toBeNull()
  })
})
