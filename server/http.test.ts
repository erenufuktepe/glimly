import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchText, type Fetch } from './http'

const link = 'https://x.test/private/secret-token.ics'

async function messageOf(url: string, fetchImpl?: Fetch): Promise<string> {
  return fetchText(url, fetchImpl).then(
    () => 'no error',
    (error: unknown) => (error as Error).message,
  )
}

describe('fetchText', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('requests a webcal link over https', async () => {
    const fetchImpl = vi.fn<Fetch>(async () => new Response('body'))

    expect(await fetchText('webcal://x.test/a.ics', fetchImpl)).toBe('body')
    expect(fetchImpl).toHaveBeenCalledWith('https://x.test/a.ics', expect.anything())
  })

  it('names itself with the package version', async () => {
    const fetchImpl = vi.fn<Fetch>(async () => new Response('body'))
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string
    }

    await fetchText(link, fetchImpl)

    const headers = new Headers(fetchImpl.mock.calls[0][1]?.headers)
    expect(headers.get('User-Agent')).toBe(`Glimly/${version}`)
  })

  it('gives up after 20 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    const fetchImpl: Fetch = async (_url, init) => {
      init?.signal?.throwIfAborted()
      return new Response('late')
    }

    expect(await messageOf(link, fetchImpl)).toBe('timed out x.test')
    expect(timeout).toHaveBeenCalledWith(20_000)
  })

  it('names only the status and host of a failed request', async () => {
    expect(await messageOf(link, async () => new Response('nope', { status: 404 }))).toBe('404 x.test')
  })

  it('never repeats the link from a network error', async () => {
    const fetchImpl: Fetch = async (url) => {
      throw new TypeError(`cannot request ${String(url)}`)
    }

    expect(await messageOf(link, fetchImpl)).toBe('fetch failed x.test')
  })

  it('says why the connection failed', async () => {
    const fetchImpl: Fetch = async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error(link), { code: 'ENOTFOUND' }) })
    }

    expect(await messageOf(link, fetchImpl)).toBe('ENOTFOUND x.test')
  })

  it('never repeats a link it cannot parse', async () => {
    expect(await messageOf('https://[secret-token')).toBe('invalid URL')
  })

  it('takes a body of exactly the limit', async () => {
    const fetchImpl: Fetch = async () => new Response('12345')

    expect(await fetchText(link, fetchImpl, { maxBytes: 5 })).toBe('12345')
  })

  it('stops reading a body past the limit', async () => {
    const cancel = vi.fn()
    // Never ends: only cancelling it stops the download.
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(1000)),
      cancel,
    })
    const fetchImpl: Fetch = async () => new Response(endless)

    const read = fetchText(link, fetchImpl, { maxBytes: 5000 })

    await expect(read).rejects.toThrow(/^too large x\.test$/)
    expect(cancel).toHaveBeenCalled()
  })

  it('limits a file too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'glimly-http-'))
    const file = join(dir, 'a.ics')
    writeFileSync(file, 'from disk')
    try {
      const read = fetchText(pathToFileURL(file).href, undefined, { maxBytes: 5 })

      await expect(read).rejects.toThrow(/^too large file$/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads a file link from disk, without naming the path when it is missing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'glimly-http-'))
    const file = join(dir, 'a.ics')
    writeFileSync(file, 'from disk')
    try {
      expect(await fetchText(pathToFileURL(file).href)).toBe('from disk')
      expect(await messageOf(pathToFileURL(join(dir, 'secret.ics')).href)).toBe('ENOENT file')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
