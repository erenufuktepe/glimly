import { Agenda } from '@/data/calendar'
import { HolidayCalendar } from '@/data/holidays'
import { WeatherReport, parseForecast } from '@/data/weather'
import { agendaEvent, localDay, openMeteoBody } from '@/test/fixtures'
import { dayBar, eveningBar } from './glassPages'

const evening = new Date(2026, 10, 30, 18, 20)

const event = (id: string, title: string, start: Date, allDay = false) =>
  agendaEvent({ id, title, start: allDay ? localDay(start) : start.toISOString(), allDay })

const agendaOf = (events: ReturnType<typeof event>[]) => Agenda.fromResponse({ events })

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute)

const report = (start = evening, options: Partial<Parameters<typeof openMeteoBody>[0]> = {}) =>
  new WeatherReport(parseForecast(openMeteoBody({ start, ...options })))

describe('eveningBar', () => {
  const agenda = agendaOf([
    event('a', 'Lunch', at(30, 12)),
    event('b', 'Dinner with friends', at(30, 19)),
    event('c', 'Call Alex', at(30, 20, 30)),
    event('d', 'Car service', at(31, 8, 30)),
  ])

  it('shows tonight and tomorrow at once, each led by its first event with a count of the rest', () => {
    const { events } = eveningBar(evening, 'fahrenheit', agenda, undefined, report())
    expect(events).toEqual([
      expect.objectContaining({ label: 'Tonight', time: '7:00 PM', title: 'Dinner with friends', more: 1 }),
      expect.objectContaining({ label: 'Tomorrow', time: '8:30 AM', title: 'Car service', more: 0 }),
    ])
    expect(events.map((row) => row.tone)).toEqual(['tonight', 'tomorrow'])
  })

  it("pairs the bar with tonight's weather and a line for tomorrow's", () => {
    expect(eveningBar(evening, 'fahrenheit', agenda, undefined, report()).weather).toMatchObject({
      big: '41°',
      note: 'Low 40° tonight',
      night: true,
      later: 'Tomorrow 51° / 31° · Rain',
    })
  })

  it('prefers weather advice over the plain low', () => {
    const cold = report(evening, { hourlyTemp: (h) => (h >= 22 ? 27 : 40) })
    expect(eveningBar(evening, 'fahrenheit', agenda, undefined, cold).weather?.note).toBe(
      'Freezing tonight, low 27°',
    )
  })

  it("carries each event's calendar colour, and none for a holiday or a placeholder", () => {
    const holidays = new HolidayCalendar([
      { name: 'Republic Day', countries: ['TR'], start: at(31, 0), days: 1 },
    ])
    const dinner = { ...event('b', 'Dinner', at(30, 19)), color: '#3d5a80' }
    const { events } = eveningBar(evening, 'fahrenheit', agendaOf([dinner]), holidays)
    expect(events.map((row) => row.color)).toEqual(['#3d5a80', undefined])
    expect(eveningBar(evening, 'fahrenheit', agendaOf([])).events[0].color).toBeUndefined()
  })

  it('says when tonight or tomorrow is empty', () => {
    const onlyTomorrow = agendaOf([event('d', 'Car service', at(31, 8, 30))])
    expect(eveningBar(evening, 'fahrenheit', onlyTomorrow).events.map((row) => row.title)).toEqual([
      'Nothing planned',
      'Car service',
    ])
    const onlyTonight = agendaOf([event('b', 'Dinner', at(30, 19))])
    expect(eveningBar(evening, 'fahrenheit', onlyTonight).events.map((row) => row.title)).toEqual([
      'Dinner',
      'Nothing on the calendar',
    ])
  })

  it('folds a quiet evening into one row', () => {
    const { events } = eveningBar(evening, 'fahrenheit', agendaOf([]))
    expect(events).toEqual([
      expect.objectContaining({ label: 'Tonight & tomorrow', title: 'Nothing planned' }),
    ])
  })

  it('leads tomorrow with its holiday, counting the events after it', () => {
    const holidays = new HolidayCalendar([
      { name: 'Republic Day', countries: ['TR'], start: at(31, 0), days: 1 },
    ])
    expect(eveningBar(evening, 'fahrenheit', agenda, holidays).events[1]).toMatchObject({
      label: 'Tomorrow',
      title: 'Republic Day',
      tone: 'holiday',
      more: 1,
    })
  })

  it('shows the temperature in the chosen units', () => {
    expect(eveningBar(evening, 'celsius', agenda, undefined, report()).weather).toMatchObject({
      big: '5°',
      note: 'Low 4° tonight',
      later: 'Tomorrow 11° / -1° · Rain',
    })
  })

  it('shows only the weather while the calendar loads', () => {
    expect(eveningBar(evening, 'fahrenheit', undefined, undefined, report())).toMatchObject({ events: [] })
  })
})

describe('dayBar', () => {
  const noon = at(30, 12, 5)

  it('shows the next timed event', () => {
    const agenda = agendaOf([event('x', 'Holiday', at(30, 0), true), event('b', 'Dinner', at(30, 19))])
    expect(dayBar(noon, 'fahrenheit', agenda, report(noon))).toMatchObject({
      events: [{ label: 'Next', time: '7:00 PM', title: 'Dinner', color: '#e07a5f' }],
      weather: { big: '41°', night: false },
    })
  })

  it('names the day when the next event is not today', () => {
    const agenda = agendaOf([event('d', 'Car service', at(31, 8, 30))])
    expect(dayBar(noon, 'fahrenheit', agenda).events[0].label).toBe('Next · Tomorrow')
  })

  it('keeps the clock and weather with nothing ahead', () => {
    expect(dayBar(noon, 'fahrenheit', agendaOf([]), report(noon))).toMatchObject({
      events: [],
      weather: { big: '41°' },
    })
  })
})
