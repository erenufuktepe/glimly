import type { AgendaResponse } from '@shared/api'
import { addDays, daysBetween, startOfDay, timeLabel } from '@/lib/format'
import { browserFetch, getJson, isRecord, type Fetcher } from './http'

export interface CalendarEvent {
  id: string
  calendar: string
  color: string
  title: string
  start: Date
  end: Date | null
  allDay: boolean
  location: string | null
}

export interface UpcomingBirthday {
  /** "Alex's birthday", without the age. */
  label: string
  date: Date
  turning: number | null
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

// Date-only values are all-day; times without an offset are already in the calendar's (local) zone.
export function parseCalendarTime(value: string): { date: Date; allDay: boolean } {
  if (DATE_ONLY.test(value)) {
    const [year, month, day] = value.split('-').map(Number)
    return { date: new Date(year, month - 1, day), allDay: true }
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`calendar: bad time ${value}`)
  return { date, allDay: false }
}

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

export function parseEvent(raw: unknown): CalendarEvent {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.calendar !== 'string' ||
    typeof raw.color !== 'string' ||
    typeof raw.title !== 'string'
  )
    throw new Error('calendar: bad event')
  if (typeof raw.start !== 'string') throw new Error('calendar: bad event start')
  const start = parseCalendarTime(raw.start)
  const end = typeof raw.end === 'string' ? parseCalendarTime(raw.end).date : null
  return {
    id: raw.id,
    calendar: raw.calendar,
    color: raw.color,
    title: raw.title,
    start: start.date,
    end,
    allDay: start.allDay,
    location: optionalText(raw.location),
  }
}

// Calendar apps title these "Alex's birthday", often with a curly apostrophe.
const BIRTHDAY_SUFFIX = /(['’]s)? birthday$/i

/** "Alex's birthday" from "Alex", "Alex birthday" or "Alex’s Birthday"; any other title naming a birthday as is. */
export function birthdayLabel(title: string): string {
  const name = title.replace(BIRTHDAY_SUFFIX, '')
  if (name === title && /birthday/i.test(title)) return title
  return `${name}'s birthday`
}

interface BirthdayEntry {
  label: string
  date: Date
  turning: number | null
}

const byStart = (a: CalendarEvent, b: CalendarEvent) => a.start.getTime() - b.start.getTime()

export function eventTime(event: CalendarEvent): string {
  return event.allDay ? 'All day' : timeLabel(event.start)
}

export class CalendarClient {
  constructor(
    private readonly fetcher: Fetcher = browserFetch,
    private readonly base = '/api',
  ) {}

  async agenda(days = 14): Promise<Agenda> {
    const body = await getJson(this.fetcher, `${this.base}/agenda?days=${days}`)
    if (!isRecord(body) || !Array.isArray(body.events)) throw new Error('calendar: bad response')
    return Agenda.fromResponse(body as unknown as AgendaResponse)
  }
}

export class Agenda {
  private constructor(
    private readonly events: CalendarEvent[],
    private readonly birthdays: BirthdayEntry[],
    /** When the device last read its calendars (the least recent of them), or null if it never has. */
    readonly checkedAt: Date | null = null,
  ) {}

  /** Birthdays are listed on their own, never among the events. */
  static fromResponse(body: AgendaResponse): Agenda {
    const events: CalendarEvent[] = []
    const birthdays: BirthdayEntry[] = []
    for (const raw of body.events) {
      const event = parseEvent(raw)
      if (raw.birthday)
        birthdays.push({
          label: birthdayLabel(event.title),
          date: startOfDay(event.start),
          turning: raw.turning,
        })
      else events.push(event)
    }
    const checkedAt = body.checkedAt ? new Date(body.checkedAt) : null
    return new Agenda(
      events.sort(byStart),
      birthdays,
      checkedAt && !isNaN(checkedAt.getTime()) ? checkedAt : null,
    )
  }

  private endOf(event: CalendarEvent): Date {
    if (event.end) return event.end
    return event.allDay ? addDays(event.start, 1) : event.start
  }

  on(day: Date): CalendarEvent[] {
    const from = startOfDay(day).getTime()
    const to = addDays(day, 1).getTime()
    return this.events.filter((event) => {
      const start = event.start.getTime()
      const end = this.endOf(event).getTime()
      return start < to && (end > from || start >= from)
    })
  }

  remainingToday(now: Date): CalendarEvent[] {
    return this.on(now).filter((event) => event.allDay || this.endOf(event).getTime() > now.getTime())
  }

  laterThisWeek(now: Date, days = 6): CalendarEvent[] {
    const from = addDays(now, 1).getTime()
    const to = addDays(now, days + 1).getTime()
    return this.events.filter((event) => {
      const start = event.start.getTime()
      return start >= from && start < to
    })
  }

  next(now: Date): CalendarEvent | null {
    return this.events.find((event) => !event.allDay && event.start.getTime() > now.getTime()) ?? null
  }

  upcomingBirthdays(now: Date, withinDays = 7): UpcomingBirthday[] {
    const today = startOfDay(now)
    return this.birthdays
      .filter(({ date }) => date >= today && daysBetween(today, date) <= withinDays)
      .sort((a, b) => a.date.getTime() - b.date.getTime())
  }
}
