import * as fs from 'node:fs'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigStore } from '../config/ConfigStore'
import type { Fetch } from '../http'
import { CalendarService } from './CalendarService'
import * as expandModule from './expand'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof fs>()
  return { ...actual, writeFileSync: vi.fn(actual.writeFileSync) }
})

vi.mock('./expand', async (importOriginal) => {
  const actual = await importOriginal<typeof expandModule>()
  return { ...actual, expandIcs: vi.fn(actual.expandIcs) }
})

const now = new Date('2027-03-10T18:00:00Z') // noon on 10 March in Chicago

const urlA = 'https://a.test/private/secret-a.ics'
const urlB = 'https://b.test/private/secret-b.ics'

const calendar = (...events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\n')

const event = (uid: string, ...lines: string[]) =>
  ['BEGIN:VEVENT', `UID:${uid}`, `SUMMARY:${uid}`, ...lines, 'END:VEVENT'].join('\n')

const icsA = calendar(event('dentist', 'DTSTART:20270311T150000Z', 'DTEND:20270311T160000Z'))
const icsB = calendar(event('standup', 'DTSTART:20270310T160000Z', 'LOCATION:Room 1'))

interface Entry {
  name: string
  url: string
  color: string
  birthdays?: boolean
  ages?: boolean
}

const home: Entry = { name: 'Home', url: urlA, color: '#e07a5f' }
const work: Entry = { name: 'Work', url: urlB, color: '#3d405b' }

/** Answers each request with what `feeds` holds for the URL at that moment. */
type Feeds = Record<string, string | number | 'hang'>

const fakeFetch =
  (feeds: Feeds): Fetch =>
  async (input, init) => {
    const feed = feeds[String(input)] ?? 404
    if (feed === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error))
      })
    }
    return typeof feed === 'number' ? new Response('nope', { status: feed }) : new Response(feed)
  }

describe('CalendarService', () => {
  let dir: string
  let cacheDir: string
  let file: string
  let store: ConfigStore
  let services: CalendarService[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-calendar-'))
    cacheDir = join(dir, 'cache')
    file = join(dir, 'glimly.yaml')
    services = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(expandModule.expandIcs).mockClear()
    vi.mocked(fs.writeFileSync).mockClear()
    configure(home, work)
    store = new ConfigStore(file)
    store.reload()
  })

  afterEach(() => {
    for (const service of services) service.stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  function configure(...calendars: Entry[]) {
    const location = '{ latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }'
    writeFileSync(
      file,
      `location: ${location}\nschedule: { day: "09:00" }\ncalendars: ${JSON.stringify(calendars)}\n`,
    )
  }

  function service(feeds: Feeds, intervalMs?: number): CalendarService {
    const created = new CalendarService({
      config: store,
      cacheDir,
      fetchImpl: fakeFetch(feeds),
      intervalMs,
    })
    services.push(created)
    return created
  }

  const uids = (calendars: CalendarService) => calendars.agenda(14, now).events.map((e) => e.title)

  it('merges the calendars, sorted, each with its name and colour', async () => {
    const calendars = service({ [urlA]: icsA, [urlB]: icsB })
    await calendars.start()

    expect(calendars.agenda(14, now).events).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{8}:standup:2027-03-10T16:00:00\.000Z$/),
        calendar: 'Work',
        color: '#3d405b',
        title: 'standup',
        start: '2027-03-10T16:00:00.000Z',
        end: null,
        allDay: false,
        location: 'Room 1',
        birthday: false,
        turning: null,
      },
      expect.objectContaining({ calendar: 'Home', color: '#e07a5f', title: 'dentist' }),
    ])
  })

  it('covers yesterday up to the given number of days, in the configured timezone', async () => {
    const day = (uid: string, date: string) => event(uid, `DTSTART;VALUE=DATE:${date}`)
    const ics = calendar(
      day('before', '20270308'),
      day('yesterday', '20270309'),
      day('last', '20270311'),
      // 23:30 on 11 March in Chicago, then 00:00 on the 12th
      event('late', 'DTSTART:20270312T053000Z'),
      event('after', 'DTSTART:20270312T060000Z'),
    )
    const calendars = service({ [urlA]: ics, [urlB]: calendar() })
    await calendars.start()

    expect(calendars.agenda(2, now).events.map((e) => e.title)).toEqual(['yesterday', 'last', 'late'])
  })

  it('keeps each calendar’s last good events through a 500, an error page and a hang', async () => {
    vi.useFakeTimers({ now })
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms)
      return controller.signal
    })
    const feeds: Feeds = { [urlA]: icsA, [urlB]: icsB }
    const calendars = service(feeds)
    await calendars.start()

    for (const bad of [500, '<!DOCTYPE html><html><body>Sign in</body></html>', 'hang'] as const) {
      feeds[urlB] = bad
      const refreshed = calendars.refresh()
      await vi.advanceTimersByTimeAsync(20_000)
      await refreshed

      expect(uids(calendars)).toEqual(['standup', 'dentist'])
    }
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['calendar "Work" failed: 500 b.test'],
      ['calendar "Work" failed: ics: not a calendar'],
      ['calendar "Work" failed: timed out b.test'],
    ])
  })

  it('dates the agenda by the calendar read least recently, which stays put while one fails', async () => {
    vi.useFakeTimers({ now })
    const feeds: Feeds = { [urlA]: icsA, [urlB]: icsB }
    const calendars = service(feeds)
    expect(calendars.agenda(14, now).checkedAt).toBeNull()
    await calendars.start()
    expect(calendars.agenda(14, now).checkedAt).toBe(now.toISOString())

    feeds[urlB] = 500
    vi.setSystemTime(new Date(now.getTime() + 60 * 60_000))
    await calendars.refresh()
    expect(calendars.agenda(14, now).checkedAt).toBe(now.toISOString())

    feeds[urlB] = icsB
    await calendars.refresh()
    expect(calendars.agenda(14, now).checkedAt).toBe(new Date(now.getTime() + 60 * 60_000).toISOString())
  })

  it('rejects a calendar over 20 MB', async () => {
    const huge = calendar(`X-PADDING:${'x'.repeat(20 * 1024 * 1024)}`)
    const calendars = service({ [urlA]: huge, [urlB]: icsB })
    await calendars.start()

    expect(uids(calendars)).toEqual(['standup'])
    expect(console.error).toHaveBeenCalledExactlyOnceWith('calendar "Home" failed: too large a.test')
  })

  it('treats a feed with an invalid RRULE as a failed fetch', async () => {
    const feeds: Feeds = { [urlA]: icsA, [urlB]: icsB }
    const calendars = service(feeds)
    await calendars.start()

    feeds[urlB] = calendar(event('bad', 'DTSTART:20270311T150000Z', 'RRULE:FREQ=SOMETIMES'))
    await calendars.refresh()

    expect(uids(calendars)).toEqual(['standup', 'dentist'])
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^calendar "Work" failed: ics: /),
    )
  })

  it('shows the cached events after a restart while the fetch fails', async () => {
    const first = service({ [urlA]: icsA, [urlB]: icsB })
    await first.start()
    first.stop()
    expect(readdirSync(join(cacheDir, 'calendars'))).toEqual([
      expect.stringMatching(/^[0-9a-f]{16}\.ics$/),
      expect.stringMatching(/^[0-9a-f]{16}\.ics$/),
    ])

    const restarted = service({ [urlA]: 500, [urlB]: 500 })
    const started = restarted.start()

    expect(uids(restarted)).toEqual(['standup', 'dentist'])
    // Until a fetch works, the cached text is as old as its file.
    expect(restarted.agenda(14, now).checkedAt).not.toBeNull()
    await started
    expect(uids(restarted)).toEqual(['standup', 'dentist'])
  })

  it.each([
    ['ages off', false, '19900312', null],
    ['ages on', true, '19900312', 37],
    ['an unknown birth year', true, '16040312', null],
    ['born this year', true, '20270312', null],
  ])('gives the age on a birthday calendar: %s', async (_case, ages, born, turning) => {
    configure({ ...home, birthdays: true, ages })
    store.reload()
    const ics = calendar(event('sam', `DTSTART;VALUE=DATE:${born}`, 'RRULE:FREQ=YEARLY'))
    const calendars = service({ [urlA]: ics })
    await calendars.start()

    expect(calendars.agenda(14, now).events).toEqual([
      expect.objectContaining({ start: '2027-03-12', birthday: true, turning }),
    ])
  })

  it('expands a calendar once per day, window length and content', async () => {
    const feeds: Feeds = { [urlA]: icsA }
    configure(home)
    store.reload()
    vi.useFakeTimers({ now })
    const calendars = service(feeds)
    await calendars.start()

    calendars.agenda(14)
    calendars.agenda(14)
    await calendars.refresh()
    expect(expandModule.expandIcs).toHaveBeenCalledTimes(1)

    calendars.agenda(7)
    calendars.agenda(14, new Date('2027-03-11T18:00:00Z'))
    expect(expandModule.expandIcs).toHaveBeenCalledTimes(3)

    feeds[urlA] = icsB
    await calendars.refresh()
    expect(uids(calendars)).toEqual(['standup'])
    expect(expandModule.expandIcs).toHaveBeenCalledTimes(4)
  })

  it('neither expands nor writes again when only DTSTAMP changes', async () => {
    const stamped = (stamp: string) =>
      calendar(
        event('dentist', `DTSTAMP:${stamp}`, 'DTSTART:20270311T150000Z', 'DESCRIPTION:a long', '  note'),
      )
    const feeds: Feeds = { [urlA]: stamped('20270310T180000Z') }
    configure(home)
    store.reload()
    vi.useFakeTimers({ now })
    const calendars = service(feeds)
    await calendars.start()
    const icsWrites = () =>
      vi.mocked(fs.writeFileSync).mock.calls.filter(([path]) => String(path).endsWith('.ics.tmp')).length

    feeds[urlA] = stamped('20270310T180500Z').replaceAll('\n', '\r\n')
    await calendars.refresh()

    expect(expandModule.expandIcs).toHaveBeenCalledTimes(1)
    expect(icsWrites()).toBe(1)
    expect(uids(calendars)).toEqual(['dentist'])
  })

  it('retries a failed cache write on the next poll', async () => {
    configure(home)
    store.reload()
    const calendars = service({ [urlA]: icsA })
    vi.mocked(fs.writeFileSync).mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    await calendars.start()
    expect(console.error).toHaveBeenCalledWith('calendar "Home" failed: disk full')
    expect(readdirSync(cacheDir, { recursive: true })).not.toContainEqual(expect.stringMatching(/\.ics$/))

    await calendars.refresh()

    expect(readdirSync(join(cacheDir, 'calendars'))).toEqual([expect.stringMatching(/^[0-9a-f]{16}\.ics$/)])
    expect(expandModule.expandIcs).toHaveBeenCalledTimes(1)
  })

  it('logs a skipped series without any link', async () => {
    const ics = calendar(event('bad-duration', 'DTSTART:20270311T150000Z', 'DURATION:nonsense'))
    const calendars = service({ [urlA]: ics, [urlB]: calendar() })
    await calendars.start()

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringMatching(/^calendar "Home": skipped bad-duration: ./),
    )
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('secret')
  })

  it('refreshes when the config changes and drops removed calendars', async () => {
    configure(home)
    store.reload()
    const calendars = service({ [urlA]: icsA, [urlB]: icsB })
    await calendars.start()

    configure(work)
    store.reload()

    await vi.waitFor(() => expect(uids(calendars)).toEqual(['standup']))
  })

  it('deletes the cache files of calendars no longer configured', async () => {
    const calendars = service({ [urlA]: icsA, [urlB]: icsB })
    await calendars.start()
    writeFileSync(join(cacheDir, 'calendars', 'notes.txt'), 'not ours')
    const before = readdirSync(join(cacheDir, 'calendars'))
    expect(before).toHaveLength(3)

    configure(work)
    store.reload()
    await calendars.refresh()

    const after = readdirSync(join(cacheDir, 'calendars'))
    expect(after).toHaveLength(2)
    expect(after).toContain('notes.txt')

    // The kept one is Work's: after a restart with every fetch failing, only its events come back.
    calendars.stop()
    const restarted = service({ [urlB]: 500 })
    await restarted.start()
    expect(uids(restarted)).toEqual(['standup'])
  })

  it('polls until stopped', async () => {
    vi.useFakeTimers({ now })
    const feeds: Feeds = { [urlA]: icsA, [urlB]: calendar() }
    const calendars = service(feeds, 1000)
    await calendars.start()

    feeds[urlA] = icsB
    await vi.advanceTimersByTimeAsync(1000)
    expect(uids(calendars)).toEqual(['standup'])

    calendars.stop()
    feeds[urlA] = icsA
    await vi.advanceTimersByTimeAsync(5000)
    expect(uids(calendars)).toEqual(['standup'])
  })
})
