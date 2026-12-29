import { jsonResponse, openMeteoBody, routedFetch } from '@/test/fixtures'
import {
  WeatherClient,
  WeatherReport,
  forecastUrl,
  formatTemp,
  parseAlerts,
  parseForecast,
  skyOf,
} from './weather'

const now = new Date(2026, 10, 30, 10, 20)
const place = { lat: 41.88, lon: -87.63 }

describe('parseForecast', () => {
  it('reads current, hourly and daily data', () => {
    const forecast = parseForecast(openMeteoBody({ start: now }))
    expect(forecast.now).toEqual({ temp: 41.2, feelsLike: 35.6, code: 0, wind: 6 })
    expect(forecast.hours[0]).toMatchObject({ feelsLike: 40, wind: 5, uv: 0 })
    expect(forecast.hours).toHaveLength(48)
    expect(forecast.days).toHaveLength(8)
    expect(forecast.days[0].sunset.getHours()).toBe(16)
  })

  it('rejects a short column', () => {
    const body = openMeteoBody({ start: now })
    body.daily.temperature_2m_max.pop()
    expect(() => parseForecast(body)).toThrow('temperature_2m_max')
  })

  it('treats missing rain chances as zero', () => {
    const body = openMeteoBody({ start: now }) as unknown as {
      hourly: { precipitation_probability: unknown[] }
    }
    body.hourly.precipitation_probability[11] = null
    expect(parseForecast(body).hours[11].rainChance).toBe(0)
  })

  it('treats a missing night-time UV index as zero', () => {
    const forecast = parseForecast(openMeteoBody({ start: now, hourlyUv: () => null }))
    expect(forecast.hours[2].uv).toBe(0)
  })

  it('asks about the given place', () => {
    const url = new URL(forecastUrl({ lat: 51.5, lon: -0.12 }))
    expect(url.searchParams.get('latitude')).toBe('51.5')
    expect(url.searchParams.get('longitude')).toBe('-0.12')
    expect(url.searchParams.get('temperature_unit')).toBe('fahrenheit')
  })

  it('asks for wind in mph and UV by the hour', () => {
    const url = new URL(forecastUrl(place))
    expect(url.searchParams.get('wind_speed_unit')).toBe('mph')
    expect(url.searchParams.get('hourly')).toContain('uv_index')
  })
})

describe('WeatherReport', () => {
  const report = (options: Partial<Parameters<typeof openMeteoBody>[0]> = {}) =>
    new WeatherReport(parseForecast(openMeteoBody({ start: now, ...options })))

  it('finds today and the next seven days', () => {
    const r = report()
    expect(r.today(now)?.high).toBe(50)
    expect(r.upcomingDays(now)).toHaveLength(7)
    expect(r.upcomingDays(now)[0].high).toBe(51)
  })

  it('starts the hourly view at the current hour', () => {
    expect(report().hoursAhead(now, 3)[0].time.getHours()).toBe(10)
  })

  it('says nothing when it stays dry', () => {
    expect(report().rainOutlook(now)).toBeNull()
  })

  it('says when rain starts', () => {
    expect(report({ hourlyRain: (h) => (h >= 16 ? 70 : 5) }).rainOutlook(now)).toBe(
      'Rain likely from about 4:00 PM',
    )
  })

  it('says when ongoing rain stops', () => {
    expect(report({ hourlyRain: (h) => (h < 13 ? 80 : 0) }).rainOutlook(now)).toBe('Rain until about 1:00 PM')
  })

  it('calls snow snow', () => {
    expect(report({ hourlyCode: (h) => (h >= 14 ? 73 : 1) }).rainOutlook(now)).toBe(
      'Snow likely from about 2:00 PM',
    )
  })

  it('covers rain that never stops', () => {
    expect(report({ hourlyRain: () => 90 }).rainOutlook(now)).toBe('Rain on and off for the next 12 hours')
  })

  it('finds the hour containing a time', () => {
    const hour = report().hourAt(new Date(2026, 11, 1, 7, 45))
    expect(hour?.time).toEqual(new Date(2026, 11, 1, 7))
  })
})

describe('WeatherReport.advice', () => {
  const report = (options: Partial<Parameters<typeof openMeteoBody>[0]> = {}) =>
    new WeatherReport(parseForecast(openMeteoBody({ start: now, ...options })))

  it('says nothing on an ordinary day', () => {
    expect(report().advice(now, 'fahrenheit')).toEqual([])
  })

  it('leads with rain or snow', () => {
    expect(report({ hourlyRain: (h) => (h >= 16 ? 70 : 5) }).advice(now, 'fahrenheit')).toEqual([
      { kind: 'rain', text: 'Rain likely from about 4:00 PM' },
    ])
    expect(report({ hourlyCode: (h) => (h >= 14 ? 73 : 1) }).advice(now, 'fahrenheit')[0].kind).toBe('snow')
  })

  it('warns of a freeze tonight', () => {
    expect(report({ hourlyTemp: (h) => (h >= 22 ? 27 : 40) }).advice(now, 'fahrenheit')).toEqual([
      { kind: 'freeze', text: 'Freezing tonight, low 27°' },
    ])
  })

  it('skips the freeze when it is already freezing', () => {
    expect(
      report({ currentTemp: 30, hourlyTemp: () => 27 })
        .advice(now, 'fahrenheit')
        .map((a) => a.kind),
    ).not.toContain('freeze')
  })

  it('names the cold, and the wind with it', () => {
    expect(report({ hourlyFeels: () => 25, hourlyWind: () => 18 }).advice(now, 'fahrenheit')).toEqual([
      { kind: 'cold', text: 'Coat weather: feels like 25°, windy' },
    ])
    expect(report({ hourlyFeels: () => 5 }).advice(now, 'fahrenheit')[0].text).toBe(
      'Bundle up: feels like 5°',
    )
    expect(report({ hourlyFeels: () => 45, hourlyWind: () => 25 }).advice(now, 'fahrenheit')[0].text).toBe(
      'Windy: feels like 45°',
    )
  })

  it('warns of heat at its peak', () => {
    const hot = report({ currentTemp: 90, hourlyTemp: () => 90, hourlyFeels: (h) => (h === 15 ? 99 : 92) })
    expect(hot.advice(now, 'fahrenheit')).toEqual([{ kind: 'heat', text: 'Hot: feels like 99° around 3 PM' }])
  })

  it('calls out a big swing either way', () => {
    expect(
      report({ currentTemp: 40, hourlyTemp: (h) => (h === 15 ? 58 : 40) }).advice(now, 'fahrenheit'),
    ).toEqual([{ kind: 'warmer', text: '18° warmer by 3 PM' }])
    expect(
      report({ currentTemp: 60, hourlyTemp: (h) => (h >= 17 ? 40 : 60) }).advice(now, 'fahrenheit'),
    ).toEqual([{ kind: 'colder', text: '20° colder by 5 PM' }])
  })

  it('gives the strong-sun window', () => {
    expect(report({ hourlyUv: (h) => (h >= 11 && h <= 14 ? 7 : 2) }).advice(now, 'fahrenheit')).toEqual([
      { kind: 'sun', text: 'Strong sun 11 AM–3 PM' },
    ])
  })

  it('gives the numbers in celsius when asked, with the same thresholds', () => {
    const freezing = report({ hourlyTemp: (h) => (h >= 22 ? 25 : 40) })
    expect(freezing.advice(now, 'celsius')[0].text).toBe('Freezing tonight, low -4°')
    expect(report({ hourlyFeels: () => 5 }).advice(now, 'celsius')[0].text).toBe('Bundle up: feels like -15°')
    expect(report({ hourlyFeels: () => 45, hourlyWind: () => 25 }).advice(now, 'celsius')[0].text).toBe(
      'Windy: feels like 7°',
    )
    const hot = report({ currentTemp: 90, hourlyTemp: () => 90, hourlyFeels: () => 99 })
    expect(hot.advice(now, 'celsius')[0].text).toMatch(/^Hot: feels like 37° around/)
    // A swing is the difference between the two temperatures on screen: 4° now, 14° at 3 PM.
    const swing = report({ currentTemp: 40, hourlyTemp: (h) => (h === 15 ? 58 : 40) })
    expect(swing.advice(now, 'celsius')[0].text).toBe('10° warmer by 3 PM')
  })

  it('keeps the most useful two', () => {
    const busy = report({
      hourlyRain: () => 90,
      hourlyTemp: (h) => (h >= 22 ? 27 : 40),
      hourlyFeels: () => 20,
    })
    expect(busy.advice(now, 'fahrenheit').map((advice) => advice.kind)).toEqual(['rain', 'freeze'])
    expect(busy.advice(now, 'fahrenheit', 3).map((advice) => advice.kind)).toEqual(['rain', 'freeze', 'cold'])
  })
})

describe('formatTemp', () => {
  it('rounds Fahrenheit and converts to Celsius', () => {
    expect(formatTemp(32, 'celsius')).toBe(0)
    expect(formatTemp(70, 'fahrenheit')).toBe(70)
    expect(formatTemp(41.2, 'fahrenheit')).toBe(41)
    expect(formatTemp(212, 'celsius')).toBe(100)
  })
})

describe('skyOf', () => {
  it('maps WMO codes', () => {
    expect(skyOf(0)).toEqual({ sky: 'clear', label: 'Clear' })
    expect(skyOf(63).sky).toBe('rain')
    expect(skyOf(95).sky).toBe('storm')
    expect(skyOf(1234).label).toBe('Mixed')
  })
})

describe('parseAlerts', () => {
  it('keeps moderate and worse alerts', () => {
    const body = {
      features: [
        {
          properties: {
            id: 'a',
            event: 'Winter Storm Warning',
            severity: 'Severe',
            ends: '2026-12-01T06:00:00-06:00',
          },
        },
        { properties: { id: 'b', event: 'Special Weather Statement', severity: 'Minor' } },
        { properties: { id: 'c' } },
      ],
    }
    const alerts = parseAlerts(body)
    expect(alerts.map((alert) => alert.event)).toEqual(['Winter Storm Warning'])
    expect(alerts[0].ends).toBeInstanceOf(Date)
  })
})

describe('WeatherClient', () => {
  it('fetches the forecast and alerts for its place', async () => {
    const client = new WeatherClient(
      place,
      routedFetch([
        [(url) => url === forecastUrl(place), () => jsonResponse(openMeteoBody({ start: now }))],
        [
          (url) => url === 'https://api.weather.gov/alerts/active?point=41.88,-87.63',
          () => jsonResponse({ features: [] }),
        ],
      ]),
    )
    await expect(client.forecast()).resolves.toBeInstanceOf(WeatherReport)
    await expect(client.alerts()).resolves.toEqual([])
  })
})
