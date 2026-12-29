import { describe, expect, it } from 'vitest'
import { isStale, staleNotes } from './freshness'

const now = new Date('2027-05-12T17:00:00Z')
const ago = (min: number) => now.getTime() - min * 60_000

describe('staleNotes', () => {
  it('says nothing through a blip, while loading or for a source not set up', () => {
    expect(
      staleNotes(
        now,
        {
          Weather: { updatedAt: ago(179), failed: true },
          Calendar: { updatedAt: 0, failed: false },
          Other: null,
        },
        ago(600),
      ),
    ).toEqual([])
  })

  it('names each source in an outage with its age', () => {
    expect(
      staleNotes(
        now,
        {
          Weather: { updatedAt: ago(250), failed: true },
          Calendar: { updatedAt: ago(180), failed: false },
        },
        ago(600),
      ),
    ).toEqual(['Weather updated 4 h ago', 'Calendar updated 3 h ago'])
  })

  it('calls a source that never loaded unavailable only once the page has waited 3 hours', () => {
    const never = { Headlines: { updatedAt: 0, failed: true } }
    expect(staleNotes(now, never, ago(179))).toEqual([])
    expect(staleNotes(now, never, ago(180))).toEqual(['Headlines unavailable'])
  })
})

describe('isStale', () => {
  it('turns at 3 hours, never for no data', () => {
    expect(isStale({ updatedAt: ago(179), failed: false }, now)).toBe(false)
    expect(isStale({ updatedAt: ago(180), failed: false }, now)).toBe(true)
    expect(isStale({ updatedAt: 0, failed: true }, now)).toBe(false)
  })
})
