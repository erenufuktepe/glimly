import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import ICAL from 'ical.js'
import { expandIcs, type Occurrence } from './expand'

// 2027-03-08 00:00 CST .. 2027-03-22 00:00 CDT (DST starts 2027-03-14).
const window = { from: new Date('2027-03-08T06:00:00Z'), to: new Date('2027-03-22T05:00:00Z') }
const zone = 'America/Chicago'

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8')
const expand = (name: string) => expandIcs(fixture(name), window, zone)
const calendar = (...events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Example//Glimly tests//EN', ...events, 'END:VCALENDAR'].join(
    '\n',
  )
const byUid = (list: Occurrence[], uid: string) => list.filter((o) => o.uid === uid)
const starts = (list: Occurrence[], uid: string) => byUid(list, uid).map((o) => o.start)

describe('expandIcs', () => {
  it('drops an EXDATE from a weekly series and keeps the rest', () => {
    const list = expand('recurring.ics')
    expect(starts(list, 'weekly-exdate@example.com')).toEqual([
      '2027-03-09T00:00:00.000Z', // Mon 8th 18:00 CST
      '2027-03-15T23:00:00.000Z', // Mon 15th 18:00 CDT
      '2027-03-17T23:00:00.000Z', // Wed 17th 18:00 CDT (the 10th is excluded)
    ])
    expect(byUid(list, 'weekly-exdate@example.com')[0]).toEqual({
      uid: 'weekly-exdate@example.com',
      title: 'Practice',
      start: '2027-03-09T00:00:00.000Z',
      end: '2027-03-09T01:00:00.000Z',
      allDay: false,
      location: null,
      firstYear: 2027,
    })
  })

  it('replaces an overridden instance with its moved time', () => {
    const list = byUid(expand('recurring.ics'), 'weekly-override@example.com')
    expect(list.map((o) => [o.start, o.end, o.title])).toEqual([
      ['2027-03-11T20:00:00.000Z', '2027-03-11T21:00:00.000Z', 'Book club (moved)'],
      ['2027-03-16T14:00:00.000Z', '2027-03-16T15:00:00.000Z', 'Book club'],
    ])
  })

  it('adds an RDATE occurrence with the series duration', () => {
    const list = byUid(expand('recurring.ics'), 'weekly-rdate@example.com')
    expect(list.map((o) => [o.start, o.end])).toEqual([
      ['2027-03-11T18:00:00.000Z', '2027-03-11T19:00:00.000Z'],
      ['2027-03-13T16:00:00.000Z', '2027-03-13T17:00:00.000Z'], // the RDATE
      ['2027-03-18T17:00:00.000Z', '2027-03-18T18:00:00.000Z'],
    ])
  })

  it('leaves out instances overridden as cancelled', () => {
    expect(starts(expand('recurring.ics'), 'cancelled-instance@example.com')).toEqual([
      '2027-03-08T13:00:00.000Z',
      '2027-03-10T13:00:00.000Z',
    ])
  })

  it('returns everything sorted by start', () => {
    const list = expand('recurring.ics')
    const sorted = [...list].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    expect(list).toEqual(sorted)
  })

  it('converts a TZID with its VTIMEZONE to UTC on both sides of DST', () => {
    const list = expand('new-york.ics')
    expect(list.map((o) => [o.start, o.end])).toEqual([
      ['2027-03-10T14:00:00.000Z', '2027-03-10T15:00:00.000Z'], // EST
      ['2027-03-17T13:00:00.000Z', '2027-03-17T14:00:00.000Z'], // EDT
    ])
    expect(list[0].location).toBe('Community center')
    expect(list[0].title).toBe('Video call')
  })

  it('reads a TZID with no VTIMEZONE (Windows name) in the fallback zone', () => {
    const list = byUid(expand('missing-timezones.ics'), 'windows-zone@example.com')
    expect(list.map((o) => [o.start, o.end])).toEqual([
      ['2027-03-10T15:00:00.000Z', '2027-03-10T15:30:00.000Z'], // CST
      ['2027-03-16T14:00:00.000Z', '2027-03-16T14:30:00.000Z'], // CDT, after the 14th
    ])
  })

  it('uses an IANA TZID without VTIMEZONE as is, and floating times in the fallback zone', () => {
    const list = expand('missing-timezones.ics')
    expect(starts(list, 'iana-no-vtimezone@example.com')).toEqual(['2027-03-12T16:00:00.000Z'])
    expect(starts(list, 'floating@example.com')).toEqual(['2027-03-12T15:00:00.000Z'])
  })

  it('puts a floating time inside the spring-forward gap on the later side', () => {
    const list = byUid(expand('missing-timezones.ics'), 'dst-gap@example.com')
    // 02:30 does not exist on 2027-03-14 in Chicago: it becomes 03:30 CDT; the end, 03:30, is the same instant.
    expect(list.map((o) => [o.start, o.end])).toEqual([
      ['2027-03-14T08:30:00.000Z', '2027-03-14T08:30:00.000Z'],
    ])
  })

  it('keeps all-day events on their calendar dates across the DST change', () => {
    const list = expand('all-day.ics')
    expect(byUid(list, 'trip@example.com')).toEqual([
      {
        uid: 'trip@example.com',
        title: 'Weekend trip',
        start: '2027-03-13',
        end: '2027-03-15',
        allDay: true,
        location: null,
        firstYear: 2027,
      },
    ])
    expect(byUid(list, 'bins@example.com').map((o) => [o.start, o.end])).toEqual([
      ['2027-03-10', '2027-03-11'],
      ['2027-03-17', '2027-03-18'],
    ])
  })

  it('expands a yearly birthday to this year with the year it started', () => {
    expect(expand('birthday.ics')).toEqual([
      {
        uid: 'birthday@example.com',
        title: 'Birthday',
        start: '2027-03-12',
        end: '2027-03-13',
        allDay: true,
        location: null,
        firstYear: 1990,
      },
    ])
  })

  it('skips a VEVENT without DTSTART and keeps the others', () => {
    expect(expand('broken.ics').map((o) => o.uid)).toEqual(['fine@example.com'])
  })

  it('includes an event that started before the window and is still running', () => {
    const early = { from: new Date('2027-03-14T12:00:00Z'), to: window.to }
    const list = expandIcs(fixture('all-day.ics'), early, zone)
    expect(list.map((o) => o.start)).toEqual(['2027-03-13', '2027-03-17'])
  })

  it('skips the past occurrences of a long-running series without working them out', () => {
    // 3 floating daily series running since 2000: ~10k past occurrences each.
    const series = Array.from(
      { length: 3 },
      (_, i) =>
        `BEGIN:VEVENT\nUID:daily-${i}@example.com\nSUMMARY:Daily ${i}\nDTSTART:20000101T08000${i}\nDTEND:20000101T09000${i}\nRRULE:FREQ=DAILY\nEND:VEVENT`,
    )
    const details = vi.spyOn(ICAL.Event.prototype, 'getOccurrenceDetails')
    try {
      const list = expandIcs(calendar(...series), window, zone)
      const first = byUid(list, 'daily-0@example.com')
      expect(first).toHaveLength(14) // the 8th to the 21st
      expect(first[0].start).toBe('2027-03-08T14:00:00.000Z') // 08:00 CST
      expect(first[13].start).toBe('2027-03-21T13:00:00.000Z') // 08:00 CDT
      expect(first[0].firstYear).toBe(2000)
      expect(list).toHaveLength(3 * 14)
      // Only occurrences near the window get the full treatment (was every one since 2000).
      expect(details.mock.calls.length).toBeLessThanOrEqual(3 * 20)
    } finally {
      details.mockRestore()
    }
  })

  it('keeps an instance moved from long before the window into it', () => {
    const text = calendar(
      'BEGIN:VEVENT\nUID:moved@example.com\nSUMMARY:Class\nDTSTART:20270201T100000Z\nDTEND:20270201T110000Z\nRRULE:FREQ=WEEKLY;COUNT=2\nEND:VEVENT',
      'BEGIN:VEVENT\nUID:moved@example.com\nSUMMARY:Class (moved)\nRECURRENCE-ID:20270201T100000Z\nDTSTART:20270312T100000Z\nDTEND:20270312T110000Z\nEND:VEVENT',
    )
    expect(expandIcs(text, window, zone).map((o) => [o.title, o.start])).toEqual([
      ['Class (moved)', '2027-03-12T10:00:00.000Z'],
    ])
  })

  it('reports a malformed series to onSkip and still returns the others', () => {
    const onSkip = vi.fn()
    const text = calendar(
      'BEGIN:VEVENT\nUID:bad-duration@example.com\nSUMMARY:Bad\nDTSTART:20270310T090000\nDURATION:bogus\nEND:VEVENT',
      'BEGIN:VEVENT\nUID:fine@example.com\nSUMMARY:Fine\nDTSTART:20270311T090000Z\nDTEND:20270311T100000Z\nEND:VEVENT',
    )
    expect(expandIcs(text, window, zone, onSkip).map((o) => o.uid)).toEqual(['fine@example.com'])
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(onSkip).toHaveBeenCalledWith('bad-duration@example.com', expect.any(String))
  })

  it('reports a series that hits the step limit to onSkip', () => {
    const onSkip = vi.fn()
    const text = calendar(
      'BEGIN:VEVENT\nUID:secondly@example.com\nSUMMARY:Ticker\nDTSTART:20200101T000000Z\nRRULE:FREQ=SECONDLY\nEND:VEVENT',
    )
    expect(expandIcs(text, window, zone, onSkip)).toEqual([])
    expect(onSkip).toHaveBeenCalledWith('secondly@example.com', 'stopped after 50000 occurrences')
  })

  it('throws on text that is not a calendar', () => {
    const html = '<!DOCTYPE html><html><body><h1>500 Internal Server Error</h1></body></html>'
    expect(() => expandIcs(html, window, zone)).toThrow(new Error('ics: not a calendar'))
  })
})
