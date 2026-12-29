import { canonicalTimeZone } from './timeZone'

describe('canonicalTimeZone', () => {
  it('gives the canonical name of an alias', () => {
    expect(canonicalTimeZone('US/Central')).toBe('America/Chicago')
    expect(canonicalTimeZone('America/Chicago')).toBe('America/Chicago')
  })

  it('keeps a name that is not a time zone', () => {
    expect(canonicalTimeZone('Not/AZone')).toBe('Not/AZone')
  })
})
