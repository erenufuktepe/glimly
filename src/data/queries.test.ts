import { describe, expect, it } from 'vitest'
import { POLL_MS } from './queries'

const MINUTE = 60_000

describe('POLL_MS', () => {
  it('asks the device server every minute, so a change on it never waits a second timer', () => {
    expect(POLL_MS.settings).toBe(MINUTE)
    expect(POLL_MS.agenda).toBe(MINUTE)
    expect(POLL_MS.headlines).toBe(MINUTE)
    expect(POLL_MS.photos).toBe(MINUTE)
  })

  it('keeps outside services at polite intervals, weather alerts every 5 minutes', () => {
    expect(POLL_MS.alerts).toBe(5 * MINUTE)
    expect(POLL_MS.forecast).toBe(15 * MINUTE)
    expect(POLL_MS.holidays).toBe(6 * 60 * MINUTE)
  })
})
