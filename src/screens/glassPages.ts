import { eventTime, type Agenda, type CalendarEvent } from '@/data/calendar'
import { holidayLabel, type HolidayCalendar } from '@/data/holidays'
import { formatTemp, skyOf, type Sky, type Units, type WeatherReport } from '@/data/weather'
import { addDays, degrees, relativeDay } from '@/lib/format'
import { isDark } from '@/lib/sun'

export type BarTone = 'next' | 'tonight' | 'tomorrow' | 'holiday'

export interface BarEvent {
  label: string
  time: string | null
  title: string
  tone: BarTone
  /** The event's calendar colour; without one the dot takes the tone's. */
  color?: string
  /** How many more follow it in the same row's span (tonight, tomorrow). */
  more?: number
}

export interface BarWeather {
  sky: Sky
  /** Current conditions after dark: the icon shows the moon. */
  night: boolean
  big: string
  note: string | null
  /** A second, quieter line: Evening's forecast for tomorrow. */
  later?: string | null
}

/** What sits beside the clock: the weather and one event row (Day) or a row each for tonight and tomorrow. */
export interface BarContent {
  weather: BarWeather | null
  events: BarEvent[]
}

const temperature = (fahrenheit: number, units: Units) => degrees(formatTemp(fahrenheit, units))

function nowWeather(report: WeatherReport, now: Date, units: Units): BarWeather {
  return {
    sky: skyOf(report.forecast.now.code).sky,
    night: isDark(now, report.today(now)),
    big: temperature(report.forecast.now.temp, units),
    note: report.advice(now, units, 1)[0]?.text ?? null,
  }
}

function tonightWeather(report: WeatherReport, now: Date, units: Units): BarWeather {
  const low = report.tonightLow(now)
  return {
    ...nowWeather(report, now, units),
    note:
      report.advice(now, units, 1)[0]?.text ??
      (low === null ? null : `Low ${temperature(low, units)} tonight`),
  }
}

/** e.g. "Tomorrow 71° / 52° · Partly cloudy". */
function tomorrowLine(report: WeatherReport, now: Date, units: Units): string | null {
  const day = report.upcomingDays(now, 1)[0]
  if (!day) return null
  return `Tomorrow ${temperature(day.high, units)} / ${temperature(day.low, units)} · ${skyOf(day.code).label}`
}

const timed = (event: CalendarEvent) => !event.allDay

/** Day: the clock, the weather now and the next timed event. */
export function dayBar(now: Date, units: Units, agenda?: Agenda, report?: WeatherReport): BarContent {
  const next = agenda?.next(now)
  const when = next ? relativeDay(next.start, now) : null
  return {
    weather: report ? nowWeather(report, now, units) : null,
    events: next
      ? [
          {
            label: when === 'Today' ? 'Next' : `Next · ${when}`,
            time: eventTime(next),
            title: next.title,
            tone: 'next',
            color: next.color,
          },
        ]
      : [],
  }
}

/** Evening: tonight's weather, and tonight and tomorrow at once, each led by its first event. */
export function eveningBar(
  now: Date,
  units: Units,
  agenda?: Agenda,
  holidays?: HolidayCalendar,
  report?: WeatherReport,
): BarContent {
  const weather = report
    ? { ...tonightWeather(report, now, units), later: tomorrowLine(report, now, units) }
    : null
  if (!agenda) return { weather, events: [] }

  const tomorrowDate = addDays(now, 1)
  const tonight = agenda.remainingToday(now).filter(timed)
  const tomorrowHolidays = holidays?.on(tomorrowDate) ?? []
  const tomorrow = agenda.on(tomorrowDate)

  if (tonight.length === 0 && tomorrow.length === 0 && tomorrowHolidays.length === 0) {
    return {
      weather,
      events: [{ label: 'Tonight & tomorrow', time: null, title: 'Nothing planned', tone: 'tonight' }],
    }
  }

  const first = tonight[0]
  const tonightRow: BarEvent = first
    ? {
        label: 'Tonight',
        time: eventTime(first),
        title: first.title,
        tone: 'tonight',
        color: first.color,
        more: tonight.length - 1,
      }
    : { label: 'Tonight', time: null, title: 'Nothing planned', tone: 'tonight' }

  // A holiday leads: it is what the whole day is.
  const tomorrowCount = tomorrowHolidays.length + tomorrow.length
  const [holiday] = tomorrowHolidays
  const [next] = tomorrow
  const tomorrowRow: BarEvent = holiday
    ? {
        label: 'Tomorrow',
        time: null,
        title: holidayLabel(holiday),
        tone: 'holiday',
        more: tomorrowCount - 1,
      }
    : next
      ? {
          label: 'Tomorrow',
          time: eventTime(next),
          title: next.title,
          tone: 'tomorrow',
          color: next.color,
          more: tomorrowCount - 1,
        }
      : { label: 'Tomorrow', time: null, title: 'Nothing on the calendar', tone: 'tomorrow' }

  return { weather, events: [tonightRow, tomorrowRow] }
}
