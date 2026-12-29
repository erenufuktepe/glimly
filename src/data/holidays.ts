import { addDays, startOfDay } from '@/lib/format'
import { browserFetch, getJson, HttpError, isRecord, type Fetcher } from './http'

export interface Holiday {
  name: string
  countries: string[]
  start: Date
  days: number
}

interface RawHoliday {
  date: string
  name: string
  global: boolean
  counties: string[]
}

// Nager lists these on the weekday off when they fall on a weekend; we show the real date.
const US_FIXED_DATES: Record<string, string> = {
  "New Year's Day": '01-01',
  'Juneteenth National Independence Day': '06-19',
  'Independence Day': '07-04',
  'Veterans Day': '11-11',
  'Christmas Day': '12-25',
}

const NOTE = /\s*\([^)]*\)\s*$/
const DAY_OF = /\s+(?:(?:First|Second|Third|Fourth) Day|Day \d+)$/

function parseDay(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function parseRaw(raw: unknown): RawHoliday {
  if (!isRecord(raw) || typeof raw.date !== 'string' || typeof raw.name !== 'string')
    throw new Error('holidays: bad entry')
  return {
    date: raw.date,
    name: raw.name,
    global: raw.global === true,
    counties: Array.isArray(raw.counties) ? raw.counties.filter((c) => typeof c === 'string') : [],
  }
}

function parseList(body: unknown): RawHoliday[] {
  if (!Array.isArray(body)) throw new Error('holidays: expected a list')
  return body.map(parseRaw)
}

const endOf = (holiday: Holiday) => addDays(holiday.start, holiday.days)

// Multi-day holidays come as one entry per day ("Eid al-Fitr First Day"); they show as one holiday.
export function holidaysFor(body: unknown, year: number, country: string, region: string | null): Holiday[] {
  const holidays: Holiday[] = []
  for (const raw of parseList(body)) {
    if (!raw.global && !(region && raw.counties.includes(region))) continue
    const name = raw.name.replace(NOTE, '').replace(DAY_OF, '').trim()
    const fixed = country === 'US' ? US_FIXED_DATES[name] : undefined
    const start = parseDay(fixed ? `${year}-${fixed}` : raw.date)
    const running = holidays.find((h) => h.name === name && h.start <= start && start <= endOf(h))
    if (!running) holidays.push({ name, countries: [country], start, days: 1 })
    // The same day again (nationwide and per region) adds nothing.
    else if (start.getTime() === endOf(running).getTime()) running.days += 1
  }
  return holidays
}

export class HolidayCalendar {
  private readonly holidays: Holiday[]

  constructor(holidays: Holiday[]) {
    this.holidays = HolidayCalendar.merge(holidays).sort((a, b) => a.start.getTime() - b.start.getTime())
  }

  private static merge(holidays: Holiday[]): Holiday[] {
    const merged: Holiday[] = []
    for (const holiday of holidays) {
      const same = merged.find(
        (h) =>
          h.name === holiday.name && h.start.getTime() === holiday.start.getTime() && h.days === holiday.days,
      )
      if (same) {
        same.countries = [...new Set([...same.countries, ...holiday.countries])]
      } else merged.push({ ...holiday, countries: [...holiday.countries] })
    }
    return merged
  }

  on(day: Date): Holiday[] {
    const time = startOfDay(day).getTime()
    return this.holidays.filter((h) => h.start.getTime() <= time && endOf(h).getTime() > time)
  }

  startingAfter(now: Date, days = 6): Holiday[] {
    const from = addDays(now, 1).getTime()
    const to = addDays(now, days + 1).getTime()
    return this.holidays.filter((h) => h.start.getTime() >= from && h.start.getTime() < to)
  }
}

export class HolidayClient {
  constructor(
    private readonly countries: string[],
    private readonly region: string | null,
    private readonly fetcher: Fetcher = browserFetch,
    private readonly base = 'https://date.nager.at/api/v3/PublicHolidays',
  ) {}

  private async year(year: number, country: string): Promise<Holiday[]> {
    const url = `${this.base}/${year}/${encodeURIComponent(country)}`
    try {
      return holidaysFor(await getJson(this.fetcher, url), year, country, this.region)
    } catch (error) {
      // Nager's answer for a code it does not know; it must not hide the other countries.
      if (error instanceof HttpError && error.status === 404) return []
      throw error
    }
  }

  // This year and next, so late December still sees January.
  async around(now: Date): Promise<HolidayCalendar> {
    const year = now.getFullYear()
    const lists = await Promise.all(
      [year, year + 1].flatMap((y) => this.countries.map((country) => this.year(y, country))),
    )
    return new HolidayCalendar(lists.flat())
  }
}

export function holidayLabel(holiday: Holiday): string {
  return holiday.days > 1 ? `${holiday.name} · ${holiday.days} days` : holiday.name
}
