import { jsonResponse, routedFetch } from '@/test/fixtures'
import { HolidayCalendar, HolidayClient, holidayLabel, holidaysFor } from './holidays'

const day = (year: number, month: number, date: number) => new Date(year, month - 1, date)

const nager = (date: string, name: string, extra: Record<string, unknown> = {}) => ({
  date,
  localName: name,
  name,
  global: true,
  counties: null,
  ...extra,
})

const US_2027 = [
  nager('2027-01-01', "New Year's Day"),
  nager('2027-02-12', "Lincoln's Birthday", { global: false, counties: ['US-IL', 'US-WI'] }),
  nager('2027-03-26', 'Good Friday', { global: false, counties: ['US-TX'] }),
  nager('2027-07-05', 'Independence Day'),
  nager('2027-10-11', 'Columbus Day', { global: false, counties: ['US-IL'] }),
  nager('2027-10-11', 'Columbus Day'),
  nager('2027-11-25', 'Thanksgiving Day'),
  nager('2027-12-24', 'Christmas Day'),
]

const TR_2027 = [
  nager('2027-01-01', "New Year's Day"),
  nager('2027-03-10', 'Eid al-Fitr First Day (Tentative Date)'),
  nager('2027-03-11', 'Eid al-Fitr Second Day (Tentative Date)'),
  nager('2027-03-12', 'Eid al-Fitr Third Day (Tentative Date)'),
  nager('2027-10-29', 'Republic Day'),
]

const us = () => holidaysFor(US_2027, 2027, 'US', 'US-IL')
const tr = () => holidaysFor(TR_2027, 2027, 'TR', 'US-IL')

describe('holidaysFor the US', () => {
  const holidays = us()
  const names = holidays.map((h) => h.name)

  it('keeps nationwide and home-region holidays, drops other regions', () => {
    expect(names).toContain("Lincoln's Birthday")
    expect(names).not.toContain('Good Friday')
  })

  it('keeps only nationwide holidays without a region', () => {
    const nationwide = holidaysFor(US_2027, 2027, 'US', null).map((h) => h.name)
    expect(nationwide).toContain('Thanksgiving Day')
    expect(nationwide).not.toContain("Lincoln's Birthday")
  })

  it('lists a holiday once when Nager has it nationwide and per state', () => {
    expect(names.filter((n) => n === 'Columbus Day')).toHaveLength(1)
  })

  it('shows fixed-date holidays on the real date, not the day off', () => {
    const date = (name: string) => holidays.find((h) => h.name === name)?.start
    expect(date('Independence Day')).toEqual(day(2027, 7, 4))
    expect(date('Christmas Day')).toEqual(day(2027, 12, 25))
    expect(date('Thanksgiving Day')).toEqual(day(2027, 11, 25))
  })
})

describe('holidaysFor another country', () => {
  const holidays = tr()

  it('takes the English name, not the local one', () => {
    const body = [nager('2027-10-29', 'Republic Day', { localName: 'Local name' })]
    expect(holidaysFor(body, 2027, 'TR', null).map((h) => h.name)).toEqual(['Republic Day'])
  })

  it('keeps the real date, without the US fixed dates', () => {
    const body = [nager('2027-12-27', 'Christmas Day')]
    expect(holidaysFor(body, 2027, 'GB', null)[0].start).toEqual(day(2027, 12, 27))
  })

  it('folds days marked "Day N"', () => {
    const body = [nager('2027-05-16', 'Feast Day 1'), nager('2027-05-17', 'Feast Day 2')]
    expect(holidaysFor(body, 2027, 'TR', null)).toEqual([
      { name: 'Feast', countries: ['TR'], start: day(2027, 5, 16), days: 2 },
    ])
  })

  it('drops the tentative note', () => {
    expect(holidays.map((h) => h.name)).toContain('Republic Day')
    expect(holidays.every((h) => !h.name.includes('Tentative'))).toBe(true)
  })

  it('folds the days of a multi-day holiday into one', () => {
    const eid = holidays.find((h) => h.name === 'Eid al-Fitr')
    expect(eid).toMatchObject({ start: day(2027, 3, 10), days: 3 })
    expect(holidayLabel(eid!)).toBe('Eid al-Fitr · 3 days')
  })
})

describe('HolidayCalendar', () => {
  const calendar = new HolidayCalendar([...us(), ...tr()])

  it('shows a holiday both countries share once, tagged with both', () => {
    expect(calendar.on(day(2027, 1, 1))).toEqual([
      expect.objectContaining({ name: "New Year's Day", countries: ['US', 'TR'] }),
    ])
  })

  it('covers every day of a multi-day holiday', () => {
    expect(calendar.on(day(2027, 3, 12)).map((h) => h.name)).toEqual(['Eid al-Fitr'])
    expect(calendar.on(day(2027, 3, 13))).toEqual([])
  })

  it('lists holidays starting in the coming week, not today', () => {
    const names = calendar.startingAfter(new Date(2027, 9, 25, 8)).map((h) => h.name)
    expect(names).toEqual(['Republic Day'])
    expect(calendar.startingAfter(new Date(2027, 9, 29, 8))).toEqual([])
  })
})

describe('HolidayClient', () => {
  it('fetches this year and next for each configured country', async () => {
    const urls: string[] = []
    const routes = routedFetch([
      [(url) => url.endsWith('/2027/US'), () => jsonResponse(US_2027)],
      [() => true, () => jsonResponse([])],
    ])
    const client = new HolidayClient(['US', 'TR'], 'US-IL', (url) => {
      urls.push(url as string)
      return routes(url)
    })
    const calendar = await client.around(new Date(2027, 11, 30))
    expect(urls.map((u) => u.slice(-7)).sort()).toEqual(['2027/TR', '2027/US', '2028/TR', '2028/US'])
    expect(calendar.on(day(2027, 12, 25)).map((h) => h.name)).toEqual(['Christmas Day'])
  })

  it('asks nothing without countries', async () => {
    const client = new HolidayClient([], null, routedFetch([]))
    const calendar = await client.around(new Date(2027, 0, 1))
    expect(calendar.on(day(2027, 1, 1))).toEqual([])
  })

  it('keeps the other countries when one code is unknown', async () => {
    const client = new HolidayClient(
      ['US', 'UK'],
      null,
      routedFetch([[(url) => url.endsWith('/US'), () => jsonResponse(US_2027)]]),
    )
    const calendar = await client.around(new Date(2027, 0, 5))
    expect(calendar.on(day(2027, 12, 25)).map((h) => h.name)).toEqual(['Christmas Day'])
  })

  it('fails when one country gets another error', async () => {
    const client = new HolidayClient(
      ['US', 'GB'],
      null,
      routedFetch([
        [(url) => url.endsWith('/US'), () => jsonResponse(US_2027)],
        [() => true, () => jsonResponse({}, 500)],
      ]),
    )
    await expect(client.around(new Date(2027, 0, 5))).rejects.toThrow('HTTP 500')
  })

  it('fails when the service does', async () => {
    const client = new HolidayClient(['US'], null, () => Promise.reject(new TypeError('offline')))
    await expect(client.around(new Date(2027, 0, 5))).rejects.toThrow()
  })
})
