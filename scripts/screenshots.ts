/**
 * Writes docs/screenshots/*.png from the sample home. The day and the weather are fixed, so a run gives
 * the same pictures, and nothing outside this computer is asked for anything. Builds first unless run with
 * `--no-build`. The pictures are written only once every screen has passed its checks.
 *
 * `--out=<folder>` writes them there instead, and `--photo=<n>` shows sample photo n on every photo screen
 * (7 is the bright one), for comparing a change before and after.
 */
import { execSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Route } from 'playwright'
import { makeHome } from '../dev/make-home'
import { paths } from '../server/paths'

const ZONE = 'America/Chicago'
// The sample events are written and read in this zone, here and in the server.
process.env.TZ = ZONE

/** A Wednesday: every screen is drawn on this day. */
const DAY = '2027-05-12'
const at = (time: string) => new Date(`${DAY}T${time}:00`)

const SCREENS = [
  // `photo` is a landscape in the sample manifest, or null for a screen that shows none.
  {
    mode: 'morning',
    file: 'morning.png',
    time: '07:15',
    photo: 3,
    ready: ['.morning__temp', '.headlines__title'],
  },
  { mode: 'day', file: 'day.png', time: '11:30', photo: 0, ready: ['.glass-bar__temp', '.glass-bar__title'] },
  {
    mode: 'evening',
    file: 'evening.png',
    time: '17:30',
    photo: 1,
    ready: ['.glass-bar__temp', '.glass-bar__title'],
  },
  {
    mode: 'windDown',
    file: 'wind-down.png',
    time: '21:30',
    photo: null,
    ready: ['.wind-down__label', '.wind-down__weather'],
  },
]

const SAMPLE_PHOTOS = 7
const TIMEOUT_MS = 30_000
/** What the app draws when something is wrong: none of it belongs in a screenshot. */
const TROUBLE = '.config-note, .stale-note, .glass-stale, .wind-down__stale, .crashed'

const root = fileURLToPath(new URL('..', import.meta.url))
const option = (name: string) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const outDir = option('out') ?? join(root, 'docs', 'screenshots')
const photoOverride = option('photo')

// Loaded into the server before it starts: its clock reads SCREENSHOT_NOW and runs on from there.
const SERVER_CLOCK = `
const Real = Date
const offset = Number(process.env.SCREENSHOT_NOW) - Real.now()
globalThis.Date = class extends Real {
  constructor(...args) { if (args.length) super(...args); else super(Real.now() + offset) }
  static now() { return Real.now() + offset }
}`

const pad = (value: number) => String(value).padStart(2, '0')
/** Local wall-clock time without an offset, as Open-Meteo sends it. */
const local = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`

/** A mild spring week in Chicago, with rain this evening and at the weekend. */
function forecast(now: Date) {
  const days = [68, 71, 64, 59, 66, 73, 75, 70].map((high, i) => ({
    date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + i),
    high,
    low: high - 19,
    code: [61, 1, 3, 61, 2, 0, 1, 3][i],
    rain: [70, 10, 20, 80, 10, 0, 5, 30][i],
  }))
  const hours = days.flatMap(({ date, high, low, rain }, day) =>
    Array.from({ length: 24 }, (_, hour) => {
      // Coldest at 4 in the morning, warmest at 4 in the afternoon.
      const warmth = (1 - Math.cos(((hour - 4) / 12) * Math.PI)) / 2
      const temp = Math.round(low + (high - low) * warmth)
      const wet = day === 0 ? hour >= 17 && hour < 19 : rain >= 50 && hour >= 12 && hour < 16
      return {
        time: new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour),
        temp,
        rain: wet ? rain : 10,
        code: wet ? 61 : 2,
        uv: hour >= 10 && hour < 16 ? 4 : 0,
      }
    }),
  )
  const current = hours[now.getHours()]
  const sun = (date: Date, time: string) => `${local(date).slice(0, 10)}T${time}`
  return {
    current: {
      temperature_2m: current.temp,
      apparent_temperature: current.temp - 2,
      weather_code: current.code,
      wind_speed_10m: 8,
    },
    hourly: {
      time: hours.map((h) => local(h.time)),
      temperature_2m: hours.map((h) => h.temp),
      apparent_temperature: hours.map((h) => h.temp - 2),
      precipitation_probability: hours.map((h) => h.rain),
      weather_code: hours.map((h) => h.code),
      wind_speed_10m: hours.map(() => 8),
      uv_index: hours.map((h) => h.uv),
    },
    daily: {
      time: days.map((d) => local(d.date).slice(0, 10)),
      weather_code: days.map((d) => d.code),
      temperature_2m_max: days.map((d) => d.high),
      temperature_2m_min: days.map((d) => d.low),
      precipitation_probability_max: days.map((d) => d.rain),
      sunrise: days.map((d) => sun(d.date, '05:32')),
      sunset: days.map((d) => sun(d.date, '20:01')),
    },
  }
}

const holidays = (year: number) =>
  [
    ['01-01', "New Year's Day"],
    ['07-04', 'Independence Day'],
    ['12-25', 'Christmas Day'],
  ].map(([date, name]) => ({ date: `${year}-${date}`, name, global: true, counties: null }))

/** The sample answer for an outside address, or null for one the page should not be asking. */
function sample(url: URL, now: Date): unknown {
  if (url.hostname === 'api.open-meteo.com') return forecast(now)
  if (url.hostname === 'api.weather.gov') return { features: [] }
  if (url.hostname === 'date.nager.at') return holidays(Number(url.pathname.split('/').at(-2)))
  return null
}

/** What a run leaves behind if it is cut short. */
const running: { server?: ChildProcess; home?: string } = {}

/** Synchronous, so it can run while the process exits. */
function cleanUp(): void {
  running.server?.kill()
  // Windows lets go of a killed process's files a moment later, hence the retries.
  if (running.home) rmSync(running.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}

/** Starts the built server over `home` and gives its address. */
async function startServer(home: string, now: Date): Promise<string> {
  const clock = `data:text/javascript,${encodeURIComponent(SERVER_CLOCK)}`
  const server = spawn(process.execPath, ['--import', clock, join(root, 'dist-server', 'main.js')], {
    env: {
      ...process.env,
      GLIMLY_HOME: home,
      HOST: '127.0.0.1',
      PORT: '0', // any free one
      SCREENSHOT_NOW: String(now.getTime()),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  running.server = server
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the server did not start')), TIMEOUT_MS)
    server.on('exit', (code) => reject(new Error(`the server exited with ${code}`)))
    server.stdout!.on('data', (chunk: Buffer) => {
      const address = /listening on (http:\/\/\S+)/.exec(chunk.toString())?.[1]
      if (!address) return
      clearTimeout(timer)
      resolve(address)
    })
  })
}

async function stopServer(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return
  const exited = new Promise((resolve) => server.once('exit', resolve))
  server.kill()
  await exited
}

async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  const deadline = performance.now() + TIMEOUT_MS
  while (!(await done())) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const getJson = async <T>(url: string) => (await (await fetch(url)).json()) as T

/** The PNG of one screen; throws rather than give one with something missing. */
async function shoot(browser: Browser, base: string, screen: (typeof SCREENS)[number]): Promise<Buffer> {
  const now = at(screen.time)
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    timezoneId: ZONE,
    locale: 'en-US',
  })
  const unexpected: string[] = []
  await context.route('**/*', async (route: Route) => {
    const url = new URL(route.request().url())
    if (url.origin === base) {
      // The server's clock starts at the first screen's time; each screen has just read its calendars.
      if (url.pathname === '/api/agenda') {
        const body = (await (await route.fetch()).json()) as object
        return route.fulfill({ json: { ...body, checkedAt: now.toISOString() } })
      }
      if (url.pathname !== '/api/photos') return route.continue()
      if (screen.photo === null) return route.continue()
      // One photo, so the shuffle cannot change the picture.
      const { photos } = (await (await route.fetch()).json()) as { photos: unknown[] }
      const pick = photoOverride === undefined ? screen.photo : Number(photoOverride) - 1
      return route.fulfill({ json: { photos: [photos[pick]] } })
    }
    const json = sample(url, now)
    if (json !== null) return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } })
    unexpected.push(url.hostname)
    return route.abort()
  })

  const page = await context.newPage()
  await page.clock.setFixedTime(now)
  await page.goto(`${base}/?mode=${screen.mode}`, { waitUntil: 'networkidle' })
  for (const selector of screen.ready) await page.locator(selector).first().waitFor()
  // Without a photo list the slideshow is a plain gradient, which has no image to be incomplete.
  if (screen.photo !== null) await page.locator('.slideshow img').first().waitFor({ state: 'attached' })
  await until(`the ${screen.mode} render ping`, async () => {
    const { mode } = await getJson<{ mode: string | null }>(`${base}/api/rendered`)
    return mode === screen.mode
  })
  await until('loading to finish', async () => (await page.getByText('Loading').count()) === 0)
  await page.waitForFunction('[...document.images].every((image) => image.complete && image.naturalWidth)')
  await page.evaluate('document.fonts.ready')
  const trouble = page.locator(TROUBLE).or(page.getByText(/unavailable/i))
  if (await trouble.count()) {
    const said = (await trouble.allInnerTexts()).join('; ')
    throw new Error(`the ${screen.mode} screen shows a problem: ${said}`)
  }
  if (unexpected.length) throw new Error(`the page asked for ${[...new Set(unexpected)].join(', ')}`)
  // Finishes the fade-ins, so no picture is caught half way.
  const png = await page.screenshot({ animations: 'disabled' })
  await context.close()
  return png
}

function build(): void {
  if (!process.argv.includes('--no-build')) {
    try {
      execSync('npm run build', { cwd: root, stdio: 'inherit' })
    } catch {
      throw new Error('the build failed, so no screenshots were taken (see its output above)')
    }
  }
  const missing = ['dist/index.html', 'dist-server/main.js'].filter((file) => !existsSync(join(root, file)))
  if (missing.length) throw new Error(`${missing.join(' and ')} missing: run without --no-build`)
}

async function main(): Promise<void> {
  build()
  process.on('exit', cleanUp)
  process.on('SIGINT', () => process.exit(130))
  process.on('SIGTERM', () => process.exit(143))
  const home = mkdtempSync(join(tmpdir(), 'glimly-screenshots-'))
  running.home = home
  let browser: Browser | undefined
  try {
    const now = at(SCREENS[0].time)
    await makeHome(home, now)
    // Dated before the sample day, or the server would take them for files still being copied.
    const { photos } = paths(home)
    const taken = new Date(now.getTime() - 86_400_000)
    await Promise.all((await readdir(photos)).map((name) => utimes(join(photos, name), taken, taken)))

    const base = new URL(await startServer(home, now)).origin
    await until('the calendars, headlines and photos', async () => {
      const [agenda, headlines, library] = await Promise.all([
        getJson<{ events: { calendar: string }[] }>(`${base}/api/agenda`),
        getJson<{ items: unknown[] }>(`${base}/api/headlines`),
        getJson<{ photos: unknown[] }>(`${base}/api/photos`),
      ])
      return (
        new Set(agenda.events.map((event) => event.calendar)).size === 3 &&
        headlines.items.length > 0 &&
        library.photos.length === SAMPLE_PHOTOS
      )
    })

    // Playwright's own signal handlers would exit before ours have run.
    browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false })
    const pictures: [file: string, png: Buffer][] = []
    for (const screen of SCREENS) pictures.push([screen.file, await shoot(browser, base, screen)])

    await mkdir(outDir, { recursive: true })
    for (const [file, png] of pictures) {
      await writeFile(join(outDir, file), png)
      console.log(`wrote ${join(outDir, file)}`)
    }
  } finally {
    await browser?.close()
    // Waited for, so the server has let go of its files before they are removed.
    if (running.server) await stopServer(running.server)
    cleanUp()
  }
}

await main()
