import type { AgendaEvent, DisplaySettings, HeadlinesResponse } from '@shared/api'

const pad = (value: number) => String(value).padStart(2, '0')

export const localDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export const localStamp = (date: Date) =>
  `${localDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`

interface ForecastOptions {
  start: Date
  hourlyRain?: (hourIndex: number) => number
  hourlyCode?: (hourIndex: number) => number
  hourlyTemp?: (hourIndex: number) => number
  hourlyFeels?: (hourIndex: number) => number
  hourlyWind?: (hourIndex: number) => number
  hourlyUv?: (hourIndex: number) => number | null
  currentTemp?: number
}

// Open-Meteo shaped body: 8 days, hourly from local midnight of `start`.
export function openMeteoBody({
  start,
  hourlyRain = () => 0,
  hourlyCode = () => 1,
  hourlyTemp = () => 40,
  hourlyFeels = hourlyTemp,
  hourlyWind = () => 5,
  hourlyUv = () => 0,
  currentTemp = 41.2,
}: ForecastOptions) {
  const midnight = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  const hours = Array.from({ length: 48 }, (_, i) => new Date(midnight.getTime() + i * 3_600_000))
  const days = Array.from(
    { length: 8 },
    (_, i) => new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() + i),
  )
  return {
    current: { temperature_2m: currentTemp, apparent_temperature: 35.6, weather_code: 0, wind_speed_10m: 6 },
    hourly: {
      time: hours.map(localStamp),
      temperature_2m: hours.map((_, i) => hourlyTemp(i)),
      apparent_temperature: hours.map((_, i) => hourlyFeels(i)),
      precipitation_probability: hours.map((_, i) => hourlyRain(i)),
      weather_code: hours.map((_, i) => hourlyCode(i)),
      wind_speed_10m: hours.map((_, i) => hourlyWind(i)),
      uv_index: hours.map((_, i) => hourlyUv(i)),
    },
    daily: {
      time: days.map(localDay),
      weather_code: days.map((_, i) => (i % 2 === 0 ? 0 : 61)),
      temperature_2m_max: days.map((_, i) => 50 + i),
      temperature_2m_min: days.map((_, i) => 30 + i),
      precipitation_probability_max: days.map(() => 20),
      sunrise: days.map((day) => `${localDay(day)}T06:58`),
      sunset: days.map((day) => `${localDay(day)}T16:59`),
    },
  }
}

export function headlinesBody(): HeadlinesResponse {
  const item = (title: string) => ({
    title,
    summary: `${title} summary`,
    source: 'Daily Example',
    published: '2026-11-30T12:00:00Z',
    link: null,
    image: null,
  })
  return { items: [item('Library opens late'), item('Rain expected')] }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export function settingsBody(overrides: Partial<DisplaySettings> = {}): DisplaySettings {
  const slots = { morning: '06:30', day: '09:00', evening: '17:00', windDown: '21:00', off: '23:00' }
  return {
    location: { latitude: 41.88, longitude: -87.63, timezone: 'America/Chicago', country: 'US' },
    units: 'fahrenheit',
    holidays: { countries: ['US'], region: 'US-IL' },
    schedule: { weekday: slots, weekend: slots },
    calendars: [],
    headlines: false,
    configError: null,
    updateNote: null,
    ...overrides,
  }
}

export function agendaEvent(
  overrides: Partial<AgendaEvent> & Pick<AgendaEvent, 'id' | 'start'>,
): AgendaEvent {
  return {
    calendar: 'Home',
    color: '#e07a5f',
    title: overrides.id,
    end: null,
    allDay: false,
    location: null,
    birthday: false,
    turning: null,
    ...overrides,
  }
}

type Route = [match: (url: string) => boolean, respond: () => Response]

export function routedFetch(routes: Route[]) {
  return (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const route = routes.find(([match]) => match(url))
    return Promise.resolve(route ? route[1]() : new Response('not found', { status: 404 }))
  }
}
