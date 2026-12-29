import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarService } from '../server/calendar/CalendarService'
import { ConfigStore } from '../server/config/ConfigStore'
import { HeadlineService } from '../server/headlines/HeadlineService'
import { paths } from '../server/paths'
import { parseConfig } from '../shared/config'
import { makeHome } from './make-home'

// Local time, as the generator dates events from the day the screen shows.
const now = new Date(2027, 2, 10, 12, 0)

const localDay = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-')

describe('makeHome', () => {
  let home: string

  beforeEach(async () => {
    // A space in the path: the file links must survive it.
    home = mkdtempSync(join(tmpdir(), 'glimly home '))
    await makeHome(home, now)
  })

  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const readConfig = () => readFileSync(paths(home).configFile, 'utf8')

  it('writes a config for the Chicago example', () => {
    const config = parseConfig(readConfig())

    expect(config.location).toEqual({
      latitude: 41.88,
      longitude: -87.63,
      timezone: 'America/Chicago',
      country: 'US',
    })
    expect(config.holidays).toEqual({ countries: ['US'], region: 'US-IL' })
    expect(config.schedule.weekend).toEqual({ morning: '08:00' })
    expect(config.calendars.map(({ birthdays, ages }) => [birthdays, ages])).toEqual([
      [false, false],
      [false, false],
      [true, true],
    ])
    expect(config.calendars.every(({ url }) => url.startsWith('file:'))).toBe(true)
    expect(config.headlines?.feeds).toEqual([expect.stringMatching(/^file:.*feed\.xml$/)])
  })

  it('writes calendars with events and birthdays dated from today, and a feed, that the server reads', async () => {
    const config = new ConfigStore(paths(home).configFile)
    config.reload()
    const calendars = new CalendarService({ config, cacheDir: paths(home).cache })
    const headlines = new HeadlineService({ config, cacheDir: paths(home).cache })
    await Promise.all([calendars.refresh(), headlines.refresh()])

    const { events } = calendars.agenda(14, now)
    const days = events.map((e) => [e.title, e.allDay ? e.start : localDay(new Date(e.start))])
    expect(days).toEqual(
      expect.arrayContaining([
        ['Dinner with friends', '2027-03-10'],
        ['Swim lesson', '2027-03-10'],
        ['Swim lesson', '2027-03-17'],
        ['Dentist', '2027-03-11'],
        ['Library books due', '2027-03-11'],
        ['Lunch with Sam', '2027-03-12'],
        ['Car service', '2027-03-15'],
      ]),
    )
    expect(events.filter((e) => e.birthday).map((e) => [e.title, e.start, e.turning])).toEqual([
      ["Alex's birthday", '2027-03-12', 37],
      ["Sam's birthday", '2027-03-15', 9],
    ])
    expect(headlines.headlines().items).toHaveLength(5)
    expect(headlines.headlines().items[0].source).toBe('Sample News')
  })

  it('keeps the weekly event at the same local time across a DST change', async () => {
    vi.stubEnv('TZ', 'America/New_York')
    try {
      // Clocks go forward on 14 March 2027.
      const before = new Date(2027, 2, 10, 12, 0)
      await makeHome(home, before)
      const config = new ConfigStore(paths(home).configFile)
      config.reload()
      const calendars = new CalendarService({ config, cacheDir: paths(home).cache })
      await calendars.refresh()

      const swims = calendars.agenda(14, before).events.filter((e) => e.title === 'Swim lesson')

      expect(swims.map((e) => new Date(e.start).getHours())).toEqual([16, 16])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('writes six photos, two of them portrait, old enough to be read at once', async () => {
    const dir = paths(home).photos
    const names = readdirSync(dir)
    const sizes = await Promise.all(names.map((name) => sharp(readFileSync(join(dir, name))).metadata()))

    expect(names).toHaveLength(7)
    expect(sizes.filter(({ width, height }) => height > width)).toHaveLength(2)
    expect(names.every((name) => Date.now() - statSync(join(dir, name)).mtimeMs > 30_000)).toBe(true)
  })

  it('keeps an edited config and rewrites the fixtures', async () => {
    const feed = join(home, 'fixtures', 'feed.xml')
    writeFileSync(paths(home).configFile, '# edited\n')
    writeFileSync(feed, 'stale')

    await makeHome(home, now)

    expect(readConfig()).toBe('# edited\n')
    expect(readFileSync(feed, 'utf8')).toContain('<rss')
  })
})
