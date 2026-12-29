import { agendaEvent, jsonResponse, routedFetch } from '@/test/fixtures'
import { Agenda, CalendarClient, eventTime, parseCalendarTime, parseEvent } from './calendar'

describe('parseCalendarTime', () => {
  it('treats a bare date as an all-day local date', () => {
    const { date, allDay } = parseCalendarTime('2026-12-02')
    expect(allDay).toBe(true)
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([2026, 11, 2, 0])
  })

  it('parses timed values and rejects junk', () => {
    expect(parseCalendarTime('2026-12-02T09:30:00').allDay).toBe(false)
    expect(() => parseCalendarTime('soon')).toThrow()
  })
})

describe('parseEvent', () => {
  const raw = agendaEvent({ id: 'a', title: 'Dentist', start: '2026-12-02T15:30:00.000Z', location: ' ' })

  it('maps API events and drops blank locations', () => {
    expect(parseEvent(raw)).toEqual({
      id: 'a',
      calendar: 'Home',
      color: '#e07a5f',
      title: 'Dentist',
      start: new Date(Date.UTC(2026, 11, 2, 15, 30)),
      end: null,
      allDay: false,
      location: null,
    })
  })

  it.each(['start', 'calendar', 'color'])('rejects events without a %s', (field) => {
    expect(() => parseEvent({ ...raw, [field]: undefined })).toThrow()
  })
})

describe('CalendarClient', () => {
  const body = { events: [agendaEvent({ id: 'vet', start: '2026-12-02T16:00:00.000Z' })] }
  const now = new Date(2026, 10, 30)

  it.each([
    [undefined, '/api/agenda?days=14'],
    [3, '/api/agenda?days=3'],
  ])('reads the agenda for %s days', async (days, expected) => {
    const client = new CalendarClient(routedFetch([[(url) => url === expected, () => jsonResponse(body)]]))
    const agenda = await client.agenda(days)
    expect(agenda.next(now)?.id).toBe('vet')
  })

  it('surfaces HTTP failures, including a server with no valid config', async () => {
    const client = new CalendarClient(
      routedFetch([[() => true, () => jsonResponse({ configError: 'location: Required' }, 503)]]),
    )
    await expect(client.agenda()).rejects.toThrow('HTTP 503')
  })

  it('rejects a body without an event list', async () => {
    const client = new CalendarClient(routedFetch([[() => true, () => jsonResponse([])]]))
    await expect(client.agenda()).rejects.toThrow('calendar: bad response')
  })
})

describe('Agenda', () => {
  const now = new Date(2026, 10, 30, 12, 0)
  // No offset: read as local time, so the expectations hold in any zone.
  const timed = (id: string, start: string, end: string | null = null) => agendaEvent({ id, start, end })
  const allDayEvent = (id: string, start: string, end: string | null = null) =>
    agendaEvent({ id, start, end, allDay: true })
  const birthday = (id: string, title: string, start: string, turning: number | null = null) =>
    agendaEvent({ id, title, start, allDay: true, birthday: true, turning })

  const agenda = Agenda.fromResponse({
    events: [
      timed('far', '2026-12-20T10:00:00'),
      timed('vet', '2026-12-02T10:00:00'),
      timed('dinner', '2026-11-30T18:00:00'),
      allDayEvent('holiday', '2026-11-30'),
      timed('morning', '2026-11-30T09:00:00', '2026-11-30T10:00:00'),
      birthday('b1', "Alex's Birthday", '2026-12-03', 46),
      birthday('b2', 'Sam birthday', '2026-11-29'),
      birthday('b3', 'Robin’s BIRTHDAY', '2026-11-30'),
      birthday('b4', 'Kim', '2026-12-07'),
      birthday('b5', 'Lee', '2026-12-08'),
    ],
  })

  it('lists the events of a day, in order', () => {
    expect(agenda.on(now).map((e) => e.id)).toEqual(['holiday', 'morning', 'dinner'])
  })

  it('keeps only what is still ahead today, plus all-day events', () => {
    expect(agenda.remainingToday(now).map((e) => e.id)).toEqual(['holiday', 'dinner'])
  })

  it('lists the rest of the week, excluding today', () => {
    expect(agenda.laterThisWeek(now).map((e) => e.id)).toEqual(['vet'])
  })

  it('finds the next timed event', () => {
    expect(agenda.next(now)?.id).toBe('dinner')
    expect(agenda.next(new Date(2026, 11, 25))).toBeNull()
  })

  it('keeps birthdays out of the event lists', () => {
    const today = Agenda.fromResponse({ events: [birthday('b', "Alex's birthday", '2026-11-30')] })
    expect(today.on(now)).toEqual([])
    expect(today.remainingToday(now)).toEqual([])
    expect(today.upcomingBirthdays(now)).toHaveLength(1)
    const later = Agenda.fromResponse({ events: [birthday('b', 'Alex', '2026-12-02')] })
    expect(later.laterThisWeek(now)).toEqual([])
    const timedBirthday = agendaEvent({ id: 't', start: '2026-12-01T09:00:00', birthday: true })
    expect(Agenda.fromResponse({ events: [timedBirthday] }).next(now)).toBeNull()
  })

  it('finds birthdays in the next week, with the age they turn and the name from the title', () => {
    expect(agenda.upcomingBirthdays(now)).toEqual([
      { label: "Robin's birthday", date: new Date(2026, 10, 30), turning: null },
      { label: "Alex's birthday", date: new Date(2026, 11, 3), turning: 46 },
      { label: "Kim's birthday", date: new Date(2026, 11, 7), turning: null },
    ])
  })

  it.each([
    ['Sam birthday', "Sam's birthday"],
    ['Birthday', 'Birthday'],
    ['Birthday - Sam', 'Birthday - Sam'],
    ['BIRTHDAY party', 'BIRTHDAY party'],
  ])('labels a birthday titled "%s" as "%s"', (title, label) => {
    const one = Agenda.fromResponse({ events: [birthday('b', title, '2026-12-01')] })
    expect(one.upcomingBirthdays(now).map((b) => b.label)).toEqual([label])
  })

  it('keeps a multi-day all-day event up to, not including, its end date', () => {
    const trip = Agenda.fromResponse({ events: [allDayEvent('trip', '2026-12-04', '2026-12-06')] })
    expect([3, 4, 5, 6].map((day) => trip.on(new Date(2026, 11, day)).length)).toEqual([0, 1, 1, 0])
  })

  it('labels all-day events', () => {
    const [holiday, , dinner] = agenda.on(now)
    expect(eventTime(holiday)).toBe('All day')
    expect(eventTime(dinner)).toBe('6:00 PM')
  })
})
