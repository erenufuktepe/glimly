/** Writes a sample GLIMLY_HOME for `npm run dev`, with everything dated from today. */
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { paths } from '../server/paths'

const BIRTHDAY_CALENDAR = 'birthdays.ics'
const CALENDARS = ['alex.ics', 'sam.ics', BIRTHDAY_CALENDAR] as const

interface Event {
  title: string
  /** Days from today. */
  day: number
  /** `HH:MM` on this computer's clock, the one the screen shows. Without it the event is all-day. */
  time?: string
  minutes?: number
  location?: string
  /** An RRULE value. */
  repeat?: string
  /** For birthdays: the year the series starts in. */
  year?: number
}

const EVENTS: Record<(typeof CALENDARS)[number], Event[]> = {
  'alex.ics': [
    { title: 'Dinner with friends', day: 0, time: '18:30', minutes: 90, location: 'Corner Bistro' },
    { title: 'Dentist', day: 1, time: '09:15', minutes: 45 },
    { title: 'Car service', day: 5, time: '10:00', minutes: 60 },
  ],
  'sam.ics': [
    // Started a week ago, so it is on today too.
    { title: 'Swim lesson', day: -7, time: '16:00', minutes: 45, repeat: 'FREQ=WEEKLY' },
    { title: 'Library books due', day: 1 },
    { title: 'Lunch with Sam', day: 2, time: '12:00', minutes: 60 },
  ],
  [BIRTHDAY_CALENDAR]: [
    { title: "Alex's birthday", day: 2, year: 1990, repeat: 'FREQ=YEARLY' },
    { title: "Sam's birthday", day: 5, year: 2018, repeat: 'FREQ=YEARLY' },
  ],
}

const HEADLINES = [
  ['City library opens a new reading garden', 'The garden has shaded seats and is open every day.'],
  ['Farmers market moves indoors for the season', 'Saturday stalls set up in the old train hall.'],
  ['New bike path links two neighbourhoods', 'The two-mile path follows the river.'],
  ['Local bakery wins regional bread award', 'Judges picked its sourdough from forty entries.'],
  ['Volunteers plant 500 trees along the lakefront', 'Oaks and maples went in over the weekend.'],
  ['Museum offers free evenings this month', 'Doors stay open until nine on Thursdays.'],
]

const LANDSCAPE = [2560, 1440] as const
const PORTRAIT = [1440, 2160] as const

const PHOTOS = [
  { from: '#1d3557', to: '#a8dadc', size: LANDSCAPE },
  { from: '#e76f51', to: '#f4a261', size: LANDSCAPE },
  { from: '#264653', to: '#2a9d8f', size: PORTRAIT },
  { from: '#3d405b', to: '#e07a5f', size: LANDSCAPE },
  { from: '#582f0e', to: '#dda15e', size: PORTRAIT },
  { from: '#0b132b', to: '#5bc0be', size: LANDSCAPE },
  // Snow under a white sky: the brightest a photo gets, for checking text over it.
  { from: '#ffffff', to: '#dce9f5', size: LANDSCAPE },
]

const stamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, '')

const dateStamp = (date: Date) => date.toISOString().slice(0, 10).replaceAll('-', '')

/** A DTSTART or DTEND in this computer's zone: a repeating event then keeps its time across a DST change. */
function zoned(property: string, date: Date): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // The UTC stamp of a date shifted by its offset reads as the local time.
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return `${property};TZID=${zone}:${stamp(local).slice(0, -1)}`
}

function vevent(event: Event, uid: string, now: Date): string[] {
  const year = now.getFullYear()
  const month = now.getMonth()
  const day = now.getDate() + event.day
  let start: string[]
  if (event.time) {
    const [hour, minute] = event.time.split(':').map(Number)
    const from = new Date(year, month, day, hour, minute)
    const to = new Date(from.getTime() + (event.minutes ?? 60) * 60_000)
    start = [zoned('DTSTART', from), zoned('DTEND', to)]
  } else {
    // A calendar date, so no time zone comes into it.
    const date = new Date(Date.UTC(year, month, day))
    if (event.year) date.setUTCFullYear(event.year)
    start = [`DTSTART;VALUE=DATE:${dateStamp(date)}`]
  }
  return [
    'BEGIN:VEVENT',
    `UID:${uid}@glimly.sample`,
    `DTSTAMP:${stamp(now)}`,
    ...start,
    `SUMMARY:${event.title}`,
    ...(event.location ? [`LOCATION:${event.location}`] : []),
    ...(event.repeat ? [`RRULE:${event.repeat}`] : []),
    'END:VEVENT',
  ]
}

function ics(name: string, events: Event[], now: Date): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Glimly//Sample//EN',
    ...events.flatMap((event, index) => vevent(event, `${name}-${index}`, now)),
    'END:VCALENDAR',
  ]
  return `${lines.join('\r\n')}\r\n`
}

function rss(now: Date): string {
  const items = HEADLINES.map(([title, summary], index) => {
    const published = new Date(now.getTime() - (index + 1) * 3_600_000).toUTCString()
    return `    <item>
      <title>${title}</title>
      <description>${summary}</description>
      <pubDate>${published}</pubDate>
    </item>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Sample News</title>
${items.join('\n')}
  </channel>
</rss>
`
}

function configYaml(fixtures: string): string {
  const link = (name: string) => JSON.stringify(pathToFileURL(join(fixtures, name)).href)
  const [alex, sam, birthdays] = CALENDARS.map(link)
  return `# Sample config made by \`npm run dev:home\`. Edit freely: it is not overwritten.
location:
  latitude: 41.88
  longitude: -87.63
  timezone: America/Chicago
  country: US
units: fahrenheit
calendars:
  - name: Alex
    url: ${alex}
    color: "#e07a5f"
  - name: Sam
    url: ${sam}
    color: "#81b29a"
  - name: Birthdays
    url: ${birthdays}
    color: "#f2cc8f"
    birthdays: true
    ages: true
holidays:
  countries: [US]
  region: US-IL
headlines:
  feeds:
    - ${link('feed.xml')}
schedule:
  morning: "06:30"
  day: "09:00"
  evening: "17:00"
  windDown: "21:00"
  off: "23:00"
  weekend:
    morning: "08:00"
`
}

async function writePhoto(file: string, { from, to, size }: (typeof PHOTOS)[number], written: Date) {
  const [width, height] = size
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${from}"/>
    <stop offset="1" stop-color="${to}"/>
  </linearGradient>
  <rect width="100%" height="100%" fill="url(#g)"/>
</svg>`
  await sharp(Buffer.from(svg)).jpeg().toFile(file)
  // The server leaves a file alone for a few seconds after a write, in case it is still being copied.
  await utimes(file, written, written)
}

/** Overwrites the sample calendars, feed and photos under `home`; an existing config is kept. */
export async function makeHome(home: string, now = new Date()): Promise<void> {
  const { config, configFile, photos } = paths(home)
  const fixtures = resolve(home, 'fixtures')
  await Promise.all([config, photos, fixtures].map((dir) => mkdir(dir, { recursive: true })))

  for (const name of CALENDARS) await writeFile(join(fixtures, name), ics(name, EVENTS[name], now))
  await writeFile(join(fixtures, 'feed.xml'), rss(now))

  const written = new Date(Date.now() - 60_000)
  await Promise.all(
    PHOTOS.map((photo, index) => writePhoto(join(photos, `sample-${index + 1}.jpg`), photo, written)),
  )

  await writeFile(configFile, configYaml(fixtures), { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `npm run dev:home -- <dir>` writes elsewhere, as the image smoke test does.
  const home = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('./home', import.meta.url))
  await makeHome(home)
  console.log(`sample home written to ${home}`)
}
