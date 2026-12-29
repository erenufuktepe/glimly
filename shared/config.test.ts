import { describe, expect, it } from 'vitest'
import { ConfigError, parseConfig, parseConfigWithWarnings } from './config'

const example = `
location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }
units: fahrenheit

calendars:
  - name: Home
    url: https://calendar.example.com/home.ics
    color: "#e07a5f"
  - name: Work
    url: webcal://calendar.example.com/work.ics
    color: "#81b29a"
  - name: Birthdays
    url: file:///tmp/example/birthdays.ics
    color: "#F2CC8F"
    birthdays: true
    ages: true

holidays:
  countries: [US]
  region: US-IL

headlines:
  feeds:
    - https://feeds.bbci.co.uk/news/rss.xml
  count: 5

schedule:
  morning: "06:30"
  day: "09:00"
  evening: "17:00"
  windDown: "21:00"
  off: "23:00"
  weekend:
    morning: "08:00"

updates: auto
version: stable

display:
  output: HDMI-A-1
  mode: 2560x1440
`

const minimal = `
location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }
schedule: { day: "09:00" }
`

function messageOf(text: string): string {
  try {
    parseConfig(text)
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError)
    return (error as ConfigError).message
  }
  throw new Error('parseConfig accepted an invalid config')
}

describe('parseConfig', () => {
  it('accepts the full example', () => {
    const config = parseConfig(example)

    expect(config.location.country).toBe('US')
    expect(config.calendars.map((calendar) => calendar.name)).toEqual(['Home', 'Work', 'Birthdays'])
    expect(config.calendars[0]).toMatchObject({ birthdays: false, ages: false })
    expect(config.calendars[2]).toMatchObject({ birthdays: true, ages: true })
    expect(config.holidays).toEqual({ countries: ['US'], region: 'US-IL' })
    expect(config.schedule.weekend).toEqual({ morning: '08:00' })
  })

  it('fills the defaults', () => {
    const config = parseConfig(minimal)

    expect(config).toMatchObject({
      units: 'fahrenheit',
      calendars: [],
      holidays: { countries: [] },
      updates: 'auto',
      version: 'stable',
      display: { output: 'auto', mode: '2560x1440' },
      share: { guest: false, configShare: false },
    })
    expect(config.headlines).toBeUndefined()
  })

  it.each(['"1.4 .0"', '"stable\\nrm"', '"$(reboot)"'])(
    'rejects %s as a version or display output, which host scripts would misread',
    (bad) => {
      expect(messageOf(`${minimal}version: ${bad}`)).toContain('version')
      expect(messageOf(`${minimal}display: { output: ${bad} }`)).toContain('display.output')
    },
  )

  it('reads the share switches', () => {
    const config = parseConfig(`${minimal}share: { guest: true, configShare: true }\n`)

    expect(config.share).toEqual({ guest: true, configShare: true })
    expect(messageOf(`${minimal}share: { guest: maybe }`)).toContain('share.guest')
  })

  it('defaults the headline count and accepts the calendar URL schemes for feeds', () => {
    const config = parseConfig(
      `${minimal}headlines: { feeds: ["http://a.example/rss", "webcal://b.example/rss", "file:///c.xml"] }`,
    )

    expect(config.headlines?.count).toBe(5)
    expect(config.headlines?.feeds).toHaveLength(3)
  })

  it.each([
    ['a bad time', example.replace('"06:30"', '"25:00"'), 'schedule.morning'],
    ['a bad weekend time', example.replace('"08:00"', '"8am"'), 'schedule.weekend.morning'],
    ['a bad colour', example.replace('"#e07a5f"', '"red"'), 'calendars.0.color'],
    [
      'an ftp calendar',
      example.replace('https://calendar.example.com', 'ftp://example.com'),
      'calendars.0.url',
    ],
    ['an ftp feed', example.replace('https://feeds', 'ftp://feeds'), 'headlines.feeds.0'],
    ['too many headlines', example.replace('count: 5', 'count: 11'), 'headlines.count'],
    ['a bad display mode', example.replace('2560x1440', '4k'), 'display.mode'],
    ['a zero-width display mode', example.replace('2560x1440', '"0x1440"'), 'display.mode'],
    ['a display mode with a leading zero', example.replace('2560x1440', '2560x01440'), 'display.mode'],
    ['an unknown timezone', example.replace('America/Chicago', 'America/Chicgo'), 'location.timezone'],
    ['a long country code', example.replace('country: US', 'country: USA'), 'location.country'],
    ['an empty schedule', `${minimal.split('schedule')[0]}schedule: {}`, 'schedule'],
    ['a weekend-only schedule', minimal.replace('day: "09:00"', 'weekend: { day: "09:00" }'), 'schedule'],
    ['a misspelled required key', minimal.replace('schedule', 'shedule'), 'schedule'],
    ['a schedule with only a misspelled slot', minimal.replace('day:', 'dya:'), 'schedule'],
    ['an empty file', '', 'config'],
  ])('rejects %s and names the field', (_case, text, field) => {
    expect(messageOf(text)).toContain(field)
  })

  it('uppercases holiday country codes and rejects ones that are not two letters', () => {
    const withCountries = (list: string) => example.replace(/countries: .*/, `countries: ${list}`)
    expect(parseConfig(withCountries('[us, Tr]')).holidays.countries).toEqual(['US', 'TR'])
    expect(() => parseConfig(withCountries('[USA]'))).toThrow('holidays.countries.0')
  })

  it('reports the line of a YAML mistake', () => {
    expect(messageOf(`${minimal}units: "celsius`)).toMatch(/invalid YAML.*line 4/)
  })

  it.each([
    ['broken YAML', 'calendars:\n  - url: "https://example.com/secret-token.ics'],
    ['an unresolved alias', 'units: *https://example.com/secret-token.ics'],
  ])('never repeats a calendar link in the message for %s', (_case, text) => {
    expect(messageOf(text)).not.toContain('secret-token')
  })
})

describe('empty keys', () => {
  it.each(['calendars', 'holidays', 'headlines', 'display'])('treats an empty %s key as absent', (key) => {
    const text = `${minimal}${key}:\n  # - commented out\n`

    expect(parseConfigWithWarnings(text)).toEqual({ config: parseConfig(minimal), unknownKeys: [] })
  })

  it('treats empty keys inside a section as absent', () => {
    const text = minimal.replace('schedule: { day: "09:00" }', 'schedule:\n  day: "09:00"\n  weekend:')

    expect(parseConfig(`${text}\nholidays:\n  countries:\n`)).toEqual(parseConfig(minimal))
  })
})

describe('headline feeds', () => {
  it.each([
    ['left out', 'headlines: { count: 3 }'],
    ['empty', 'headlines:\n  feeds: []'],
    ['all commented out', 'headlines:\n  feeds:\n    # - https://a.example/rss\n'],
  ])('are none when %s', (_case, headlines) => {
    expect(parseConfig(`${minimal}${headlines}`).headlines?.feeds).toEqual([])
  })
})

describe('empty keys deeper down', () => {
  it('treats an empty weekend slot as absent', () => {
    const text = minimal.replace(
      'schedule: { day: "09:00" }',
      'schedule:\n  day: "09:00"\n  weekend:\n    morning:',
    )

    expect(parseConfig(text).schedule).toEqual({ day: '09:00', weekend: {} })
  })

  it('treats an empty key in a calendar entry as absent', () => {
    const text = `${minimal}calendars:
  - name: Home
    url: https://calendar.example.com/home.ics
    color: "#e07a5f"
    birthdays:
`

    expect(parseConfig(text).calendars[0]).toMatchObject({ name: 'Home', birthdays: false })
  })
})

describe('parseConfigWithWarnings', () => {
  it('strips unknown keys at any level and reports their paths', () => {
    const text = `${example.replace('    color: "#e07a5f"', '    color: "#e07a5f"\n    colour: red')}wallpaper: { blur: true }`

    const { config, unknownKeys } = parseConfigWithWarnings(text)

    expect(unknownKeys).toEqual(['calendars.0.colour', 'wallpaper'])
    expect(config).toEqual(parseConfig(example))
    expect(config).not.toHaveProperty('wallpaper')
    expect(config.calendars[0]).not.toHaveProperty('colour')
  })

  it('reports nothing for a config it fully understands', () => {
    expect(parseConfigWithWarnings(example).unknownKeys).toEqual([])
  })

  it('loads an older config that still has the dropped web upload switch, with a warning', () => {
    const { config, unknownKeys } = parseConfigWithWarnings(`${minimal}filebrowser: true\n`)

    expect(unknownKeys).toEqual(['filebrowser'])
    expect(config).toEqual(parseConfig(minimal))
  })

  it('never repeats a link used as a key', () => {
    const { unknownKeys } = parseConfigWithWarnings(`${minimal}"https://example.com/secret-token.ics": 1`)

    expect(unknownKeys).toEqual(['<link>'])
  })
})
