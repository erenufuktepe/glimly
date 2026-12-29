import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import {
  agendaEvent,
  headlinesBody,
  jsonResponse,
  localDay,
  openMeteoBody,
  routedFetch,
  settingsBody,
} from '@/test/fixtures'
import type * as TimeZone from '@/lib/timeZone'
import { deviceTimeZone } from '@/lib/timeZone'
import App from './App'

const NOW = new Date(2026, 10, 30, 7, 42)

function renderApp(mode?: string) {
  window.history.replaceState(null, '', mode ? `/?mode=${mode}` : '/')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  )
}

vi.mock('@/lib/timeZone', async (importOriginal) => ({
  ...(await importOriginal<typeof TimeZone>()),
  deviceTimeZone: vi.fn(),
}))

/** Makes the browser report `zone` as its time zone. */
function deviceZone(zone: string) {
  vi.mocked(deviceTimeZone).mockReturnValue(zone)
}

beforeEach(() => {
  deviceZone('America/Chicago')
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.stubGlobal(
    'fetch',
    vi.fn(
      routedFetch([
        [(url) => url === '/api/settings', () => jsonResponse(settingsBody({ headlines: true }))],
        [(url) => url === '/api/rendered', () => new Response(null, { status: 204 })],
        [
          (url) => url === '/api/agenda?days=14',
          () =>
            jsonResponse({
              events: [
                agendaEvent({
                  id: 'e1',
                  title: 'Dentist',
                  start: `${localDay(NOW)}T09:30:00`,
                  location: 'Oak Street Dental',
                }),
                agendaEvent({
                  id: 'e2',
                  title: 'Dinner with friends',
                  color: '#3d5a80',
                  start: `${localDay(NOW)}T18:00:00`,
                }),
                agendaEvent({ id: 'e3', title: 'Car service', start: '2026-12-01T08:30:00' }),
                agendaEvent({
                  id: 'b1',
                  title: "Alex's birthday",
                  start: '2026-12-03',
                  allDay: true,
                  birthday: true,
                }),
              ],
            }),
        ],
        [
          (url) => url.startsWith('https://api.open-meteo.com/'),
          () => jsonResponse(openMeteoBody({ start: NOW })),
        ],
        [(url) => url.startsWith('https://api.weather.gov/'), () => jsonResponse({ features: [] })],
        [(url) => url === '/api/headlines', () => jsonResponse(headlinesBody())],
        [(url) => url === '/api/photos', () => jsonResponse({ photos: [] })],
      ]),
    ),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('App', () => {
  // Answers the given routes first, then whatever `beforeEach` set up.
  const override = (...routes: Parameters<typeof routedFetch>[0]) => {
    const base = vi.mocked(fetch).getMockImplementation()!
    const own = routedFetch(routes)
    vi.mocked(fetch).mockImplementation((input, init) =>
      routes.some(([match]) => match(input as string)) ? own(input) : base(input, init),
    )
  }
  it('shows the morning dashboard at 7:42 AM', async () => {
    renderApp()
    expect(await screen.findByText('Dentist')).toBeInTheDocument()
    expect(screen.getByText('7:42')).toBeInTheDocument()
    expect(screen.getByText('Monday, November 30')).toBeInTheDocument()
    expect(await screen.findByText('Library opens late')).toBeInTheDocument()
    expect(screen.getAllByText('Daily Example')).toHaveLength(2)
    expect(await screen.findByText('41°')).toBeInTheDocument()
    expect(screen.getByText("Alex's birthday")).toBeInTheDocument()
  })

  it("makes room for today's birthday and the week's holiday on a busy morning", async () => {
    // A card measured at 25rem: what shows is planned from that, not down to jsdom lacking ResizeObserver.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe() {
          this.callback()
        }
        disconnect() {}
      },
    )
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('today-card') ? 25 * 16 : 0
    })
    const events = Array.from({ length: 3 }, (_, i) =>
      agendaEvent({
        id: `busy${i}`,
        title: `Busy ${i + 1}`,
        start: `${localDay(NOW)}T${10 + i}:00:00`,
        location: `Room ${i + 1}`,
      }),
    )
    const birthday = agendaEvent({
      id: 'alex',
      title: "Alex's birthday",
      start: localDay(NOW),
      allDay: true,
      birthday: true,
    })
    override(
      [(url) => url.startsWith('/api/agenda'), () => jsonResponse({ events: [...events, birthday] })],
      [
        (url) => url.includes('date.nager.at'),
        () => jsonResponse([{ date: '2026-12-03', name: 'Example Day', global: true, counties: null }]),
      ],
    )
    const { container } = renderApp('morning')
    expect(await screen.findByText("Alex's birthday")).toBeInTheDocument()
    expect(await screen.findByText('Example Day')).toBeInTheDocument()
    expect(container.querySelectorAll('.week__item--birthday, .week__item--holiday')).toHaveLength(2)
    expect(container.querySelector('.events__where')).toBeNull()
    // Three rows of today would not leave room for both: one gives way.
    expect(container.querySelectorAll('.events__item')).toHaveLength(2)
    expect(screen.getByText('+1 more')).toBeInTheDocument()
  })

  it('shows the next event in the glass bar during the day', async () => {
    renderApp('day')
    expect(await screen.findByText('Dentist')).toBeInTheDocument()
    expect(screen.getByText('Next · 9:30 AM')).toBeInTheDocument()
  })

  it("shows tonight's first event and tomorrow's together in the evening bar", async () => {
    vi.setSystemTime(new Date(2026, 10, 30, 17, 30))
    const { container } = renderApp('evening')
    expect(await screen.findByText('Dinner with friends')).toBeInTheDocument()
    expect(screen.getByText('Tonight · 6:00 PM')).toBeInTheDocument()
    expect(container.querySelector('.glass-bar__dot')).toHaveStyle({ backgroundColor: '#3d5a80' })
    expect(screen.getByText(/Car service/)).toBeInTheDocument()
    expect(container.querySelectorAll('.glass-bar__event')).toHaveLength(2)
  })

  it("shows tomorrow's first event when winding down", async () => {
    renderApp('windDown')
    expect(await screen.findByText(/Car service/)).toBeInTheDocument()
    expect(screen.getByText('Screen turns off at 11:00 PM')).toBeInTheDocument()
  })

  it('gives tomorrow morning, sunrise and the moon when winding down', async () => {
    renderApp('windDown')
    expect(await screen.findByText('7 AM tomorrow · 40°')).toBeInTheDocument()
    expect(screen.getByText('Sunrise 6:58 AM')).toBeInTheDocument()
    expect(screen.getByText(/moon|crescent|quarter|gibbous/i)).toBeInTheDocument()
  })

  it('puts weather advice under the temperature during the day', async () => {
    override([
      (url) => url.startsWith('https://api.open-meteo.com/'),
      () => jsonResponse(openMeteoBody({ start: NOW, hourlyFeels: () => 20 })),
    ])
    renderApp('day')
    expect(await screen.findByText('Coat weather: feels like 20°')).toBeInTheDocument()
  })

  it('tints the photos with the light outside', async () => {
    const { container } = renderApp('morning')
    await screen.findByText('41°')
    // 7:42, sunrise 6:58: still dawn.
    expect(container.querySelector('.sun-tint--dawn')).toBeInTheDocument()
  })

  it('goes dark when off', () => {
    const { container } = renderApp('off')
    expect(container.querySelector('.screen.off')).toBeInTheDocument()
  })

  const settingsWith = (overrides: Parameters<typeof settingsBody>[0]) =>
    override([(url) => url === '/api/settings', () => jsonResponse(settingsBody(overrides))])
  const requested = () => vi.mocked(fetch).mock.calls.map(([url]) => url as string)

  it('has no headlines card when headlines are off', async () => {
    settingsWith({ headlines: false })
    renderApp('morning')
    expect(await screen.findByText('41°')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Headlines' })).not.toBeInTheDocument()
    expect(requested()).not.toContain('/api/headlines')
  })

  it('says when there are no headlines', async () => {
    override([(url) => url === '/api/headlines', () => jsonResponse({ items: [] })])
    renderApp('morning')
    expect(await screen.findByText('No headlines right now')).toBeInTheDocument()
  })

  it("shows the weather for the settings' place in its units", async () => {
    settingsWith({
      location: { latitude: 10, longitude: 20, timezone: 'UTC', country: 'GB' },
      units: 'celsius',
    })
    renderApp('morning')
    expect(await screen.findByText('5°')).toBeInTheDocument()
    expect(screen.getByText(/Feels 2°/)).toHaveTextContent('H 10° L -1°')
    expect(requested().find((url) => url.includes('open-meteo'))).toContain('latitude=10&longitude=20')
    // Weather alerts come from the US weather service only.
    expect(requested().some((url) => url.includes('api.weather.gov'))).toBe(false)
  })

  it('asks for alerts in the US and holidays for the configured countries', async () => {
    settingsWith({ holidays: { countries: ['GB'], region: null } })
    renderApp('day')
    await vi.waitFor(() => {
      expect(requested().some((url) => url.includes('api.weather.gov'))).toBe(true)
      expect(requested().some((url) => url.endsWith('/2026/GB'))).toBe(true)
    })
    expect(requested().some((url) => url.endsWith('/US'))).toBe(false)
  })

  it('renders without weather or holidays while there are no settings', async () => {
    override([(url) => url === '/api/settings', () => jsonResponse({ configError: 'bad' }, 503)])
    renderApp('morning')
    expect(await screen.findByText('Dentist')).toBeInTheDocument()
    expect(screen.getByText('Loading weather…')).toBeInTheDocument()
    expect(requested().some((url) => /open-meteo|weather\.gov|nager/.test(url))).toBe(false)
  })

  it('says so when the sources are down', async () => {
    vi.mocked(fetch).mockImplementation(
      routedFetch([
        [(url) => url === '/api/settings', () => jsonResponse(settingsBody({ headlines: true }))],
      ]),
    )
    renderApp('morning')
    expect(await screen.findByText('Headlines unavailable')).toBeInTheDocument()
    expect(await screen.findByText('Calendar unavailable')).toBeInTheDocument()
  })

  const serveSettings = (respond: () => Response) =>
    vi.mocked(fetch).mockImplementation(
      routedFetch([
        [(url) => url === '/api/settings', respond],
        [(url) => url === '/api/rendered', () => new Response(null, { status: 204 })],
      ]),
    )
  const pings = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => url === '/api/rendered')
      .map(([, init]) => init?.body)

  it("follows the server's schedule", async () => {
    const slots = { morning: '08:00', off: '23:00' }
    serveSettings(() => jsonResponse(settingsBody({ schedule: { weekday: slots, weekend: slots } })))
    const { container } = renderApp()
    await vi.waitFor(() => expect(container.querySelector('.screen.off')).toBeInTheDocument())
    expect(screen.queryByText(/Config error/)).not.toBeInTheDocument()
  })

  it("takes the wind-down's screen-off time from the schedule", async () => {
    const slots = { windDown: '20:00', off: '22:15' }
    serveSettings(() => jsonResponse(settingsBody({ schedule: { weekday: slots, weekend: slots } })))
    renderApp('windDown')
    expect(await screen.findByText('Screen turns off at 10:15 PM')).toBeInTheDocument()
  })

  it('notes the first line of a config error over the running screen', async () => {
    serveSettings(() => jsonResponse(settingsBody({ configError: 'units: Invalid option\nmore detail' })))
    renderApp('day')
    expect(await screen.findByText('Config error: units: Invalid option')).toBeInTheDocument()
  })

  it('keeps the default schedule and says why when there is no valid config', async () => {
    serveSettings(() => jsonResponse({ configError: 'location: Required' }, 503))
    const { container } = renderApp()
    expect(await screen.findByText('Config error: location: Required')).toBeInTheDocument()
    expect(container.querySelector('.screen.morning')).toBeInTheDocument()
  })

  it("notes when this device's time zone differs from the config", async () => {
    deviceZone('UTC')
    serveSettings(() => jsonResponse(settingsBody()))
    renderApp('day')
    expect(
      await screen.findByText("This device's time zone (UTC) differs from the config (America/Chicago)"),
    ).toBeInTheDocument()
  })

  it('says nothing about the time zone when it matches the config', async () => {
    serveSettings(() => jsonResponse(settingsBody()))
    renderApp('day')
    await vi.waitFor(() => expect(pings()).toEqual(['{"mode":"day"}']))
    expect(screen.queryByText(/time zone/)).not.toBeInTheDocument()
  })

  it('takes an alias of the device time zone as the same zone', async () => {
    const settings = settingsBody()
    serveSettings(() =>
      jsonResponse({ ...settings, location: { ...settings.location, timezone: 'US/Central' } }),
    )
    renderApp('day')
    await vi.waitFor(() => expect(pings()).toEqual(['{"mode":"day"}']))
    expect(screen.queryByText(/time zone/)).not.toBeInTheDocument()
  })

  const rolledBack = 'Update 1.4.0 failed and was rolled back'

  it('notes a rolled-back update on the morning screen, over a time zone mismatch', async () => {
    deviceZone('UTC')
    serveSettings(() => jsonResponse(settingsBody({ updateNote: rolledBack })))
    renderApp('morning')
    expect(await screen.findByText(rolledBack)).toBeInTheDocument()
    expect(screen.queryByText(/time zone/)).not.toBeInTheDocument()
  })

  it('keeps a rolled-back update off the other screens', async () => {
    serveSettings(() => jsonResponse(settingsBody({ updateNote: rolledBack })))
    renderApp('day')
    await vi.waitFor(() => expect(pings()).toEqual(['{"mode":"day"}']))
    expect(screen.queryByText(rolledBack)).not.toBeInTheDocument()
  })

  it('notes a config error rather than a rolled-back update', async () => {
    serveSettings(() =>
      jsonResponse(settingsBody({ configError: 'units: Invalid option', updateNote: rolledBack })),
    )
    renderApp('morning')
    expect(await screen.findByText('Config error: units: Invalid option')).toBeInTheDocument()
    expect(screen.queryByText(rolledBack)).not.toBeInTheDocument()
  })

  it('notes a config error rather than a time zone mismatch', async () => {
    deviceZone('UTC')
    serveSettings(() => jsonResponse(settingsBody({ configError: 'units: Invalid option' })))
    renderApp('day')
    expect(await screen.findByText('Config error: units: Invalid option')).toBeInTheDocument()
    expect(screen.queryByText(/time zone/)).not.toBeInTheDocument()
  })

  it.each([
    ['there is no valid config', () => jsonResponse({ configError: 'location: Required' }, 503)],
    ['the settings fail', () => new Response('nope', { status: 500 })],
  ])('tells the server nothing while %s', async (_case, respond) => {
    serveSettings(respond)
    renderApp('morning')
    await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/settings', expect.anything()))
    expect(await screen.findByText('7:42')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(pings()).toEqual([])
  })

  it('tells the server once about each mode it has drawn', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(2026, 10, 30, 8, 59))
    renderApp()
    await vi.waitFor(() => expect(pings()).toEqual(['{"mode":"morning"}']))
    await act(() => vi.advanceTimersByTimeAsync(61_000))
    await vi.waitFor(() => expect(pings()).toEqual(['{"mode":"morning"}', '{"mode":"day"}']))
  })

  it('tells the server when the screen goes off', async () => {
    renderApp('off')
    await vi.waitFor(() => expect(pings()).toEqual(['{"mode":"off"}']))
  })
})
