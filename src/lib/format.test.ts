import { agoLabel, clockParts, degrees, longDate, relativeDay, shortTimeLabel, timeLabel } from './format'

describe('format', () => {
  it('splits the clock into a 12-hour time and meridiem', () => {
    expect(clockParts(new Date(2026, 10, 30, 0, 5))).toEqual({ time: '12:05', meridiem: 'AM' })
    expect(clockParts(new Date(2026, 10, 30, 12, 0))).toEqual({ time: '12:00', meridiem: 'PM' })
    expect(clockParts(new Date(2026, 10, 30, 19, 42))).toEqual({ time: '7:42', meridiem: 'PM' })
  })

  it('labels times, dropping :00 in the short form', () => {
    expect(timeLabel(new Date(2026, 10, 30, 14, 0))).toBe('2:00 PM')
    expect(shortTimeLabel(new Date(2026, 10, 30, 14, 0))).toBe('2 PM')
    expect(shortTimeLabel(new Date(2026, 10, 30, 9, 30))).toBe('9:30 AM')
  })

  it('writes the long date', () => {
    expect(longDate(new Date(2026, 10, 30))).toBe('Monday, November 30')
  })

  it('names days relative to now', () => {
    const now = new Date(2026, 10, 30, 22)
    expect(relativeDay(new Date(2026, 10, 30, 8), now)).toBe('Today')
    expect(relativeDay(new Date(2026, 11, 1, 1), now)).toBe('Tomorrow')
    expect(relativeDay(new Date(2026, 11, 3), now)).toBe('Thursday')
  })

  it('rounds degrees and ages', () => {
    expect(degrees(41.6)).toBe('42°')
    expect(agoLabel(0, 40 * 60_000)).toBe('40 min ago')
    expect(agoLabel(0, 150 * 60_000)).toBe('3 h ago')
  })
})
