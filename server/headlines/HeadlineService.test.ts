import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigStore } from '../config/ConfigStore'
import type { Fetch } from '../http'
import { HeadlineService } from './HeadlineService'

const urlA = 'https://a.test/private/secret-a.xml'
const urlB = 'https://b.test/private/secret-b.xml'

/** A feed with one item per title, each published at that day of March 2027. */
const feed = (source: string, ...days: number[]) =>
  `<rss><channel><title>${source}</title>${days
    .map((day) => `<item><title>${source} ${day}</title><pubDate>${day} Mar 2027 12:00 GMT</pubDate></item>`)
    .join('')}</channel></rss>`

/** Answers each request with what `feeds` holds for the URL at that moment. */
type Feeds = Record<string, string | number>

const fakeFetch = (feeds: Feeds) =>
  vi.fn<Fetch>(async (input) => {
    const body = feeds[String(input)] ?? 404
    return typeof body === 'number' ? new Response('nope', { status: body }) : new Response(body)
  })

describe('HeadlineService', () => {
  let dir: string
  let cacheDir: string
  let file: string
  let store: ConfigStore
  let services: HeadlineService[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-headlines-'))
    cacheDir = join(dir, 'cache')
    file = join(dir, 'glimly.yaml')
    services = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
    configure([urlA, urlB])
    store = new ConfigStore(file)
    store.reload()
  })

  afterEach(() => {
    for (const service of services) service.stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  function configure(feeds: string[], count = 5) {
    const location = '{ latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }'
    writeFileSync(
      file,
      `location: ${location}\nschedule: { day: "09:00" }\nheadlines: ${JSON.stringify({ feeds, count })}\n`,
    )
  }

  function service(fetchImpl: Fetch, intervalMs?: number): HeadlineService {
    const created = new HeadlineService({ config: store, cacheDir, fetchImpl, intervalMs })
    services.push(created)
    return created
  }

  const titles = (headlines: HeadlineService) => headlines.headlines().items.map((item) => item.title)

  it('merges the feeds newest first and keeps `count`', async () => {
    configure([urlA, urlB], 3)
    store.reload()
    const headlines = service(fakeFetch({ [urlA]: feed('A', 8, 4), [urlB]: feed('B', 9, 6) }))
    await headlines.start()

    expect(titles(headlines)).toEqual(['B 9', 'A 8', 'B 6'])
  })

  it('keeps a feed’s last good items through an error page and a 500', async () => {
    const feeds: Feeds = { [urlA]: feed('A', 8), [urlB]: feed('B', 9) }
    const headlines = service(fakeFetch(feeds))
    await headlines.start()

    feeds[urlA] = feed('A', 10)
    for (const bad of ['<!DOCTYPE html><html><body>Sign in</body></html>', 500]) {
      feeds[urlB] = bad
      await headlines.refresh()

      expect(titles(headlines)).toEqual(['A 10', 'B 9'])
    }
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['headline feed b.test failed: not a feed'],
      ['headline feed b.test failed: 500 b.test'],
    ])
  })

  it('rejects a feed over 5 MB', async () => {
    configure([urlA])
    store.reload()
    const huge = feed('A', 8).replace('<channel>', `<channel><!--${'x'.repeat(5 * 1024 * 1024)}-->`)
    const headlines = service(fakeFetch({ [urlA]: huge }))
    await headlines.start()

    expect(titles(headlines)).toEqual([])
    expect(console.error).toHaveBeenCalledExactlyOnceWith('headline feed a.test failed: too large a.test')
  })

  it('shows the cached items after a restart while the fetch fails', async () => {
    const first = service(fakeFetch({ [urlA]: feed('A', 8), [urlB]: feed('B', 9) }))
    await first.start()
    first.stop()
    expect(readdirSync(join(cacheDir, 'feeds'))).toEqual([
      expect.stringMatching(/^[0-9a-f]{16}\.json$/),
      expect.stringMatching(/^[0-9a-f]{16}\.json$/),
    ])

    const restarted = service(fakeFetch({ [urlA]: 500, [urlB]: 500 }))
    const started = restarted.start()

    expect(titles(restarted)).toEqual(['B 9', 'A 8'])
    await started
    expect(titles(restarted)).toEqual(['B 9', 'A 8'])
  })

  it('retries a failed cache write on the next poll, showing the items meanwhile', async () => {
    configure([urlA])
    store.reload()
    // A file where the cache directory belongs makes every write fail.
    mkdirSync(cacheDir)
    writeFileSync(join(cacheDir, 'feeds'), '')
    const headlines = service(fakeFetch({ [urlA]: feed('A', 8) }))
    await headlines.start()

    expect(titles(headlines)).toEqual(['A 8'])
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^headline feed a\.test failed: /))
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('secret')

    rmSync(join(cacheDir, 'feeds'))
    await headlines.refresh()

    expect(readdirSync(join(cacheDir, 'feeds'))).toHaveLength(1)
  })

  it('runs one more refresh after the running one, never a parallel one', async () => {
    configure([urlA])
    store.reload()
    const answers: ((response: Response) => void)[] = []
    const fetchImpl = vi.fn<Fetch>(() => new Promise((resolve) => answers.push(resolve)))
    const headlines = service(fetchImpl)

    const first = headlines.refresh()
    const second = headlines.refresh()
    const third = headlines.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    answers[0](new Response(feed('A', 8)))
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    answers[1](new Response(feed('A', 9)))
    await Promise.all([first, second, third])

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(titles(headlines)).toEqual(['A 9'])

    const later = headlines.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    answers[2](new Response(feed('A', 10)))
    await later
  })

  it('refreshes when the config changes and drops removed feeds', async () => {
    configure([urlA])
    store.reload()
    const headlines = service(fakeFetch({ [urlA]: feed('A', 8), [urlB]: feed('B', 9) }))
    await headlines.start()

    configure([urlB])
    store.reload()

    await vi.waitFor(() => expect(titles(headlines)).toEqual(['B 9']))

    configure([])
    store.reload()
    expect(headlines.headlines()).toEqual({ items: [] })
  })

  it('deletes the cache files of feeds no longer configured', async () => {
    const headlines = service(fakeFetch({ [urlA]: feed('A', 8), [urlB]: feed('B', 9) }))
    await headlines.start()
    const [fileA, fileB] = readdirSync(join(cacheDir, 'feeds')).sort()
    writeFileSync(join(cacheDir, 'feeds', 'notes.txt'), 'not ours')

    configure([urlA])
    store.reload()
    await headlines.refresh()

    const left = readdirSync(join(cacheDir, 'feeds'))
    expect(left).toHaveLength(2)
    expect(left).toContain('notes.txt')
    expect([fileA, fileB].filter((name) => left.includes(name))).toHaveLength(1)

    configure([])
    store.reload()
    await headlines.refresh()
    expect(readdirSync(join(cacheDir, 'feeds'))).toEqual(['notes.txt'])
  })

  it('polls every 30 minutes until stopped', async () => {
    vi.useFakeTimers()
    configure([urlA])
    store.reload()
    const fetchImpl = fakeFetch({ [urlA]: feed('A', 8) })
    const headlines = service(fetchImpl)
    await headlines.start()

    await vi.advanceTimersByTimeAsync(30 * 60_000 - 1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    headlines.stop()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
