import type { DisplaySettings } from '@shared/api'
import { shortTimeLabel, timeLabel } from '@/lib/format'
import { browserFetch, getJson, isFiniteNumber, isRecord, type Fetcher } from './http'

export interface Place {
  lat: number
  lon: number
}

export type Units = DisplaySettings['units']

// Forecasts and thresholds are in °F; every temperature on screen is converted here.
export function formatTemp(fahrenheit: number, units: Units): number {
  return Math.round(units === 'celsius' ? ((fahrenheit - 32) * 5) / 9 : fahrenheit)
}

export type Sky = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm'

export interface Hour {
  time: Date
  temp: number
  feelsLike: number
  rainChance: number
  code: number
  wind: number
  uv: number
}

export interface Day {
  date: Date
  code: number
  high: number
  low: number
  rainChance: number | null
  sunrise: Date
  sunset: Date
}

export interface Forecast {
  now: { temp: number; feelsLike: number; code: number; wind: number }
  hours: Hour[]
  days: Day[]
}

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast'

export function forecastUrl(place: Place): string {
  const params = new URLSearchParams({
    latitude: String(place.lat),
    longitude: String(place.lon),
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
    hourly:
      'temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,uv_index',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    timezone: 'auto',
    forecast_days: '8',
  })
  return `${OPEN_METEO}?${params}`
}

// Open-Meteo returns local wall-clock strings without an offset ("2026-11-30T16:00"); with
// timezone=auto they match the device's own zone, so the browser parses them as local.
function localTime(value: unknown, name: string): Date {
  if (typeof value !== 'string') throw new Error(`forecast: bad ${name}`)
  const text = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) throw new Error(`forecast: bad ${name}`)
  return date
}

function column(block: Record<string, unknown>, name: string, length: number, nullable = false) {
  const values = block[name]
  if (!Array.isArray(values) || values.length !== length) throw new Error(`forecast: bad ${name}`)
  return values.map((value: unknown) => {
    if (isFiniteNumber(value) || (nullable && value === null)) return value
    throw new Error(`forecast: bad ${name}`)
  })
}

export function parseForecast(body: unknown): Forecast {
  if (!isRecord(body) || !isRecord(body.current) || !isRecord(body.hourly) || !isRecord(body.daily))
    throw new Error('forecast: missing data')
  const { current, hourly, daily } = body
  if (
    !isFiniteNumber(current.temperature_2m) ||
    !isFiniteNumber(current.apparent_temperature) ||
    !isFiniteNumber(current.weather_code) ||
    !isFiniteNumber(current.wind_speed_10m)
  )
    throw new Error('forecast: bad current')
  if (!Array.isArray(hourly.time) || !Array.isArray(daily.time)) throw new Error('forecast: bad time')

  const hourCount = hourly.time.length
  const hourTemps = column(hourly, 'temperature_2m', hourCount) as number[]
  const hourFeels = column(hourly, 'apparent_temperature', hourCount) as number[]
  const hourRain = column(hourly, 'precipitation_probability', hourCount, true) as (number | null)[]
  const hourCodes = column(hourly, 'weather_code', hourCount) as number[]
  const hourWind = column(hourly, 'wind_speed_10m', hourCount) as number[]
  // UV is null at night and past the last forecast day it covers.
  const hourUv = column(hourly, 'uv_index', hourCount, true) as (number | null)[]

  const dayCount = daily.time.length
  const codes = column(daily, 'weather_code', dayCount) as number[]
  const highs = column(daily, 'temperature_2m_max', dayCount) as number[]
  const lows = column(daily, 'temperature_2m_min', dayCount) as number[]
  const rain = column(daily, 'precipitation_probability_max', dayCount, true) as (number | null)[]
  const sunrise = daily.sunrise
  const sunset = daily.sunset
  if (!Array.isArray(sunrise) || !Array.isArray(sunset)) throw new Error('forecast: bad sun times')

  return {
    now: {
      temp: current.temperature_2m,
      feelsLike: current.apparent_temperature,
      code: current.weather_code,
      wind: current.wind_speed_10m,
    },
    hours: hourly.time.map((time: unknown, i) => ({
      time: localTime(time, 'hourly time'),
      temp: hourTemps[i],
      feelsLike: hourFeels[i],
      rainChance: hourRain[i] ?? 0,
      code: hourCodes[i],
      wind: hourWind[i],
      uv: hourUv[i] ?? 0,
    })),
    days: daily.time.map((date: unknown, i) => ({
      date: localTime(date, 'daily time'),
      code: codes[i],
      high: highs[i],
      low: lows[i],
      rainChance: rain[i],
      sunrise: localTime(sunrise[i], 'sunrise'),
      sunset: localTime(sunset[i], 'sunset'),
    })),
  }
}

const SKIES: [codes: number[], sky: Sky, label: string][] = [
  [[0], 'clear', 'Clear'],
  [[1, 2], 'partly', 'Partly cloudy'],
  [[3], 'cloudy', 'Cloudy'],
  [[45, 48], 'fog', 'Fog'],
  [[51, 53, 55, 56, 57], 'drizzle', 'Drizzle'],
  [[61, 63, 65, 66, 67, 80, 81, 82], 'rain', 'Rain'],
  [[71, 73, 75, 77, 85, 86], 'snow', 'Snow'],
  [[95, 96, 99], 'storm', 'Thunderstorms'],
]

export function skyOf(code: number): { sky: Sky; label: string } {
  const match = SKIES.find(([codes]) => codes.includes(code))
  return match ? { sky: match[1], label: match[2] } : { sky: 'cloudy', label: 'Mixed' }
}

const WET: Sky[] = ['drizzle', 'rain', 'snow', 'storm']
const LIKELY = 50

export type AdviceKind = 'rain' | 'snow' | 'freeze' | 'cold' | 'wind' | 'heat' | 'warmer' | 'colder' | 'sun'

export interface Advice {
  kind: AdviceKind
  text: string
}

// Thresholds in °F and mph; tuned so an ordinary day says nothing.
const BUNDLE_UP = 10
const COAT = 32
const FREEZING = 32
const WINDY_MPH = 20
const BREEZY_MPH = 15
const WINDY_FEELS_MAX = 50
const HOT_FEELS = 95
const SWING = 15
const STRONG_UV = 6

const isWet = (hour: Hour) => hour.rainChance >= LIKELY || WET.includes(skyOf(hour.code).sky)
const isSnow = (hour: Hour) => skyOf(hour.code).sky === 'snow'

export class WeatherReport {
  constructor(readonly forecast: Forecast) {}

  today(now: Date): Day | undefined {
    return this.forecast.days.find((day) => day.date.toDateString() === now.toDateString())
  }

  upcomingDays(now: Date, count = 7): Day[] {
    return this.forecast.days.filter((day) => day.date.toDateString() !== now.toDateString()).slice(0, count)
  }

  hoursAhead(now: Date, count: number): Hour[] {
    const currentHour = new Date(now)
    currentHour.setMinutes(0, 0, 0)
    return this.forecast.hours.filter((hour) => hour.time >= currentHour).slice(0, count)
  }

  // The forecast hour that contains `time`.
  hourAt(time: Date): Hour | undefined {
    const start = new Date(time)
    start.setMinutes(0, 0, 0)
    return this.forecast.hours.find((hour) => hour.time.getTime() === start.getTime())
  }

  // One plain sentence about rain in the next 12 hours, or null when it stays dry.
  rainOutlook(now: Date): string | null {
    return this.wetAdvice(now)?.text ?? null
  }

  /**
   * The few weather facts worth a sentence, most useful first: rain or snow, a freeze tonight,
   * cold or wind, heat, a big temperature swing, strong sun. An ordinary day gives none.
   */
  advice(now: Date, units: Units, limit = 2): Advice[] {
    const candidates = [
      this.wetAdvice(now),
      this.freezeAdvice(now, units),
      this.coldAdvice(now, units),
      this.heatAdvice(now, units),
      this.swingAdvice(now, units),
      this.sunAdvice(now),
    ]
    return candidates.filter((advice): advice is Advice => advice !== null).slice(0, limit)
  }

  private wetAdvice(now: Date): Advice | null {
    const ahead = this.hoursAhead(now, 12)
    if (ahead.length === 0) return null
    const describe = (hour: Hour, text: string): Advice =>
      isSnow(hour) ? { kind: 'snow', text: `Snow ${text}` } : { kind: 'rain', text: `Rain ${text}` }

    if (isWet(ahead[0])) {
      const stop = ahead.findIndex((hour) => !isWet(hour))
      if (stop === -1) return describe(ahead[0], 'on and off for the next 12 hours')
      return describe(ahead[0], `until about ${timeLabel(ahead[stop].time)}`)
    }
    const first = ahead.find(isWet)
    return first ? describe(first, `likely from about ${timeLabel(first.time)}`) : null
  }

  // Coldest hour of tonight (6 PM to 9 AM tomorrow) still ahead of `now`.
  tonightLow(now: Date): number | null {
    const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18)
    const morning = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9)
    const night = this.forecast.hours.filter(
      (hour) => hour.time >= evening && hour.time <= morning && hour.time >= now,
    )
    return night.length === 0 ? null : Math.min(...night.map((hour) => hour.temp))
  }

  // Only news while it is still above freezing now.
  private freezeAdvice(now: Date, units: Units): Advice | null {
    if (this.forecast.now.temp <= FREEZING) return null
    const low = this.tonightLow(now)
    return low !== null && low <= FREEZING
      ? { kind: 'freeze', text: `Freezing tonight, low ${formatTemp(low, units)}°` }
      : null
  }

  private coldAdvice(now: Date, units: Units): Advice | null {
    const ahead = this.hoursAhead(now, 6)
    if (ahead.length === 0) return null
    const coldest = ahead.reduce((a, b) => (b.feelsLike < a.feelsLike ? b : a))
    const feels = Math.round(coldest.feelsLike)
    const shown = formatTemp(coldest.feelsLike, units)
    const wind = Math.max(...ahead.map((hour) => hour.wind))
    if (feels <= BUNDLE_UP) return { kind: 'cold', text: `Bundle up: feels like ${shown}°` }
    if (feels <= COAT)
      return {
        kind: 'cold',
        text: `Coat weather: feels like ${shown}°${wind >= BREEZY_MPH ? ', windy' : ''}`,
      }
    if (feels <= WINDY_FEELS_MAX && wind >= WINDY_MPH)
      return { kind: 'wind', text: `Windy: feels like ${shown}°` }
    return null
  }

  private heatAdvice(now: Date, units: Units): Advice | null {
    const ahead = this.hoursAhead(now, 12)
    if (ahead.length === 0) return null
    const hottest = ahead.reduce((a, b) => (b.feelsLike > a.feelsLike ? b : a))
    if (hottest.feelsLike < HOT_FEELS) return null
    return {
      kind: 'heat',
      text: `Hot: feels like ${formatTemp(hottest.feelsLike, units)}° around ${shortTimeLabel(hottest.time)}`,
    }
  }

  private swingAdvice(now: Date, units: Units): Advice | null {
    const ahead = this.hoursAhead(now, 10).slice(1)
    if (ahead.length === 0) return null
    const current = this.forecast.now.temp
    // The difference between the two temperatures as the screen shows them.
    const apart = (low: number, high: number) => formatTemp(high, units) - formatTemp(low, units)
    const warmest = ahead.reduce((a, b) => (b.temp > a.temp ? b : a))
    const coldest = ahead.reduce((a, b) => (b.temp < a.temp ? b : a))
    const rise = Math.round(warmest.temp - current)
    const drop = Math.round(current - coldest.temp)
    if (rise >= SWING && rise >= drop)
      return {
        kind: 'warmer',
        text: `${apart(current, warmest.temp)}° warmer by ${shortTimeLabel(warmest.time)}`,
      }
    if (drop >= SWING)
      return {
        kind: 'colder',
        text: `${apart(coldest.temp, current)}° colder by ${shortTimeLabel(coldest.time)}`,
      }
    return null
  }

  private sunAdvice(now: Date): Advice | null {
    const strong = this.hoursAhead(now, 12).filter((hour) => hour.uv >= STRONG_UV)
    if (strong.length === 0) return null
    const from = strong[0].time
    const until = new Date(strong[strong.length - 1].time.getTime() + 3_600_000)
    return { kind: 'sun', text: `Strong sun ${shortTimeLabel(from)}–${shortTimeLabel(until)}` }
  }
}

export interface WeatherAlert {
  id: string
  event: string
  severity: string
  ends: Date | null
}

const NWS_ALERTS = 'https://api.weather.gov/alerts/active'
const SHOWN_SEVERITIES = ['Extreme', 'Severe', 'Moderate']

export function parseAlerts(body: unknown): WeatherAlert[] {
  if (!isRecord(body) || !Array.isArray(body.features)) throw new Error('alerts: bad body')
  return body.features
    .map((feature: unknown): WeatherAlert | null => {
      if (!isRecord(feature) || !isRecord(feature.properties)) return null
      const { id, event, severity, ends, expires } = feature.properties
      if (typeof id !== 'string' || typeof event !== 'string' || typeof severity !== 'string') return null
      const until = typeof ends === 'string' ? ends : typeof expires === 'string' ? expires : null
      return { id, event, severity, ends: until ? new Date(until) : null }
    })
    .filter((alert): alert is WeatherAlert => alert !== null && SHOWN_SEVERITIES.includes(alert.severity))
}

export class WeatherClient {
  constructor(
    private readonly place: Place,
    private readonly fetcher: Fetcher = browserFetch,
  ) {}

  async forecast(): Promise<WeatherReport> {
    return new WeatherReport(parseForecast(await getJson(this.fetcher, forecastUrl(this.place))))
  }

  async alerts(): Promise<WeatherAlert[]> {
    const url = `${NWS_ALERTS}?point=${this.place.lat},${this.place.lon}`
    return parseAlerts(await getJson(this.fetcher, url, { headers: { Accept: 'application/geo+json' } }))
  }
}
