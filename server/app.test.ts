import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { VersionInfo } from '../shared/api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { ConfigStore } from './config/ConfigStore'
import { HeadlineService } from './headlines/HeadlineService'

const links = [
  'https://example.com/private/family.ics',
  'webcal://example.com/private/work.ics',
  'https://example.com/private/news.xml',
]

const yaml = `
location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }
calendars:
  - { name: Home, url: "${links[0]}", color: "#e07a5f", birthdays: true }
  - { name: Work, url: "${links[1]}", color: "#3d405b" }
holidays: { countries: [US], region: US-IL }
headlines: { feeds: ["${links[2]}"] }
schedule: { morning: "06:30", day: "09:00", weekend: { morning: "08:00" } }
`

describe('createApp', () => {
  let dir: string
  let staticDir: string
  let file: string
  let store: ConfigStore
  let app: FastifyInstance

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-app-'))
    staticDir = mkdtempSync(join(tmpdir(), 'glimly-static-'))
    writeFileSync(join(staticDir, 'index.html'), '<title>Glimly</title>')
    file = join(dir, 'glimly.yaml')
    writeFileSync(file, yaml)
    store = new ConfigStore(file)
    store.start()
    app = createApp({ config: store, staticDir, version: '1.2.3' })
  })

  afterEach(async () => {
    await app.close()
    store.stop()
    rmSync(dir, { recursive: true, force: true })
    rmSync(staticDir, { recursive: true, force: true })
  })

  const settings = () => app.inject('/api/settings')

  it('serves the display settings, with the weekend merged over the weekdays', async () => {
    const response = await settings()

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      location: { latitude: 41.88, longitude: -87.63, timezone: 'America/Chicago', country: 'US' },
      units: 'fahrenheit',
      holidays: { countries: ['US'], region: 'US-IL' },
      schedule: {
        weekday: { morning: '06:30', day: '09:00' },
        weekend: { morning: '08:00', day: '09:00' },
      },
      calendars: [
        { name: 'Home', color: '#e07a5f' },
        { name: 'Work', color: '#3d405b' },
      ],
      headlines: true,
      configError: null,
      updateNote: null,
    })
  })

  it('passes on the update note', async () => {
    const noted = createApp({
      config: store,
      staticDir: null,
      version: '1.2.3',
      updateNote: () => 'Update 1.4.0 failed and was rolled back',
    })

    expect((await noted.inject('/api/settings')).json()).toMatchObject({
      updateNote: 'Update 1.4.0 failed and was rolled back',
    })
    await noted.close()
  })

  it('never includes a calendar or feed link', async () => {
    const { body } = await settings()

    for (const link of links) expect(body).not.toContain(link)
    expect(body).not.toContain('example.com')
  })

  it('has defaults for what the config leaves out', async () => {
    writeFileSync(
      file,
      'location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }\nschedule: { day: "09:00" }',
    )
    store.reload()

    expect((await settings()).json()).toMatchObject({
      holidays: { countries: [], region: null },
      calendars: [],
      headlines: false,
    })
  })

  it('reports a broken config while serving the last valid one', async () => {
    writeFileSync(file, 'location: {')
    store.reload()

    const body = (await settings()).json()

    expect(body.configError).toBe(store.error())
    expect(body.configError).toContain('invalid YAML')
    expect(body.calendars).toHaveLength(2)
  })

  it('answers 503 with the reason when there has never been a valid config', async () => {
    const empty = new ConfigStore(join(dir, 'missing', 'glimly.yaml'))
    empty.start()
    const unconfigured = createApp({ config: empty, staticDir: null, version: '1.2.3' })

    const response = await unconfigured.inject('/api/settings')

    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ configError: empty.error() })
    await unconfigured.close()
    empty.stop()
  })

  it('serves the version and health', async () => {
    expect((await app.inject('/api/version')).json()).toEqual({
      version: '1.2.3',
      bootId: expect.any(String),
    })
    expect((await app.inject('/api/health')).json()).toEqual({ ok: true })
  })

  it('keeps one boot id per server start and a new one after a restart', async () => {
    const bootId = (await app.inject('/api/version')).json<VersionInfo>().bootId
    expect(bootId).toMatch(/^[0-9a-f-]{36}$/)
    expect((await app.inject('/api/version')).json<VersionInfo>().bootId).toBe(bootId)

    const restarted = createApp({ config: store, staticDir: null, version: '1.2.3' })
    expect((await restarted.inject('/api/version')).json<VersionInfo>().bootId).not.toBe(bootId)
    await restarted.close()
  })

  describe('/api/agenda', () => {
    const agenda = vi.fn(() => ({ events: [] }))
    let served: FastifyInstance

    beforeEach(() => {
      agenda.mockClear()
      served = createApp({ config: store, staticDir: null, version: '1.2.3', agenda: { agenda } })
    })

    afterEach(() => served.close())

    it('asks for 14 days unless told otherwise', async () => {
      expect((await served.inject('/api/agenda')).json()).toEqual({ events: [] })
      expect((await served.inject('/api/agenda?days=31')).statusCode).toBe(200)
      expect(agenda.mock.calls).toEqual([[14], [31]])
    })

    it.each(['0', '99', '1.5', 'soon'])('rejects days=%s', async (days) => {
      expect((await served.inject(`/api/agenda?days=${days}`)).statusCode).toBe(400)
      expect(agenda).not.toHaveBeenCalled()
    })

    it('answers 503 when there has never been a valid config', async () => {
      const empty = new ConfigStore(join(dir, 'missing.yaml'))
      empty.reload()
      const unconfigured = createApp({ config: empty, staticDir: null, version: '1', agenda: { agenda } })

      const response = await unconfigured.inject('/api/agenda')

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ configError: empty.error() })
      expect(agenda).not.toHaveBeenCalled()
      await unconfigured.close()
    })
  })

  describe('/api/headlines', () => {
    const item = {
      title: 'Fair',
      summary: '',
      source: 'Example',
      published: '2027-03-10T12:00:00.000Z',
      link: null,
      image: null,
    }

    it('serves what the headline source holds', async () => {
      const headlines = { headlines: () => ({ items: [item] }) }
      const served = createApp({ config: store, staticDir: null, version: '1', headlines })

      expect((await served.inject('/api/headlines')).json()).toEqual({ items: [item] })
      await served.close()
    })

    it('is empty when the config has no headlines', async () => {
      writeFileSync(
        file,
        'location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }\nschedule: { day: "09:00" }',
      )
      store.reload()
      const headlines = new HeadlineService({ config: store, cacheDir: join(dir, 'cache') })
      await headlines.refresh()
      const served = createApp({ config: store, staticDir: null, version: '1', headlines })

      expect((await served.inject('/api/headlines')).json()).toEqual({ items: [] })
      await served.close()
    })

    it('answers 503 when there has never been a valid config', async () => {
      const empty = new ConfigStore(join(dir, 'missing.yaml'))
      empty.reload()
      const headlines = new HeadlineService({ config: empty, cacheDir: join(dir, 'cache') })
      const unconfigured = createApp({ config: empty, staticDir: null, version: '1', headlines })

      const response = await unconfigured.inject('/api/headlines')

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ configError: empty.error() })
      await unconfigured.close()
    })
  })

  it('remembers the last render ping', async () => {
    expect(app.rendered()).toBeNull()

    const response = await app.inject({ method: 'POST', url: '/api/rendered', payload: { mode: 'day' } })

    expect(response.statusCode).toBe(204)
    expect(app.rendered()).toEqual({ at: expect.any(Date), mode: 'day' })
  })

  it('answers the last render ping', async () => {
    expect((await app.inject('/api/rendered')).json()).toEqual({ at: null, mode: null })

    await app.inject({ method: 'POST', url: '/api/rendered', payload: { mode: 'morning' } })
    const response = await app.inject('/api/rendered')

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ at: app.rendered()!.at.toISOString(), mode: 'morning' })
  })

  it('rejects a render ping without a mode', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/rendered', payload: {} })

    expect(response.statusCode).toBe(400)
    expect(app.rendered()).toBeNull()
  })

  it('answers 404 JSON for an unknown API path', async () => {
    const response = await app.inject('/api/nope')

    expect(response.statusCode).toBe(404)
    expect(response.headers['content-type']).toContain('application/json')
  })

  it('serves index.html at /', async () => {
    const response = await app.inject('/?mode=day')

    expect(response.statusCode).toBe(200)
    expect(response.body).toBe('<title>Glimly</title>')
  })
})
