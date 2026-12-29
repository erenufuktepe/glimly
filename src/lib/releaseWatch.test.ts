import { entryScriptOf, ReleaseWatcher } from './releaseWatch'

const page = (entry: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head></html>`

const serving =
  (html: string, status = 200) =>
  () =>
    Promise.resolve(new Response(html, { status }))

/** Serves the page and, in turn, each of `bootIds` from /api/version (the last one repeats); null fails. */
function server(entry: string, bootIds: (string | null)[]) {
  let call = 0
  return (url: string) => {
    if (url === '/index.html') return Promise.resolve(new Response(page(entry)))
    const bootId = bootIds[Math.min(call++, bootIds.length - 1)]
    if (bootId === null) return Promise.reject(new Error('offline'))
    return Promise.resolve(Response.json({ version: '1.0.0', bootId }))
  }
}

describe('ReleaseWatcher', () => {
  it('reads the entry script from built html', () => {
    expect(entryScriptOf(page('/assets/index-abc.js'))).toBe('/assets/index-abc.js')
    expect(entryScriptOf('<html></html>')).toBeNull()
  })

  it('sees a new release when the entry script changes', async () => {
    const watcher = new ReleaseWatcher('/assets/index-abc.js', serving(page('/assets/index-def.js')))
    await expect(watcher.hasNewRelease()).resolves.toBe(true)
  })

  it('stays put on the same release, errors, or dev builds', async () => {
    await expect(
      new ReleaseWatcher('/assets/index-abc.js', serving(page('/assets/index-abc.js'))).hasNewRelease(),
    ).resolves.toBe(false)
    await expect(new ReleaseWatcher('/assets/index-abc.js', serving('', 502)).hasNewRelease()).resolves.toBe(
      false,
    )
    await expect(
      new ReleaseWatcher('/assets/index-abc.js', () => Promise.reject(new Error('offline'))).hasNewRelease(),
    ).resolves.toBe(false)
    await expect(new ReleaseWatcher(null, serving(page('/x.js'))).hasNewRelease()).resolves.toBe(false)
  })

  it('sees a server restart when the boot id changes, with the same entry script', async () => {
    const watcher = new ReleaseWatcher('/a.js', server('/a.js', ['boot-1', 'boot-1', 'boot-2']))
    await expect(watcher.hasNewRelease()).resolves.toBe(false)
    await expect(watcher.hasNewRelease()).resolves.toBe(false)
    await expect(watcher.hasNewRelease()).resolves.toBe(true)
  })

  it('compares with the first boot id it saw, not the last', async () => {
    const watcher = new ReleaseWatcher(null, server('/a.js', ['boot-1', 'boot-2', 'boot-1']))
    await watcher.hasNewRelease()
    await expect(watcher.hasNewRelease()).resolves.toBe(true)
    await expect(watcher.hasNewRelease()).resolves.toBe(false)
  })

  it('does not reload when /api/version fails or has no boot id', async () => {
    const watcher = new ReleaseWatcher('/a.js', server('/a.js', ['boot-1', null, 'boot-1']))
    await expect(watcher.hasNewRelease()).resolves.toBe(false)
    await expect(watcher.hasNewRelease()).resolves.toBe(false)
    await expect(watcher.hasNewRelease()).resolves.toBe(false)

    const old = new ReleaseWatcher('/a.js', (url) =>
      Promise.resolve(
        url === '/index.html' ? new Response(page('/a.js')) : Response.json({ version: '1.0.0' }),
      ),
    )
    await expect(old.hasNewRelease()).resolves.toBe(false)
    await expect(old.hasNewRelease()).resolves.toBe(false)
    await expect(new ReleaseWatcher('/a.js', server('/a.js', ['boot-1'])).hasNewRelease()).resolves.toBe(
      false,
    )
    const failing = new ReleaseWatcher('/a.js', (url) =>
      Promise.resolve(
        url === '/index.html' ? new Response(page('/a.js')) : new Response('', { status: 502 }),
      ),
    )
    await expect(failing.hasNewRelease()).resolves.toBe(false)
  })

  it('polls and reports once a release lands', async () => {
    vi.useFakeTimers()
    const onNew = vi.fn()
    const stop = new ReleaseWatcher('/a.js', serving(page('/b.js'))).start(1000, onNew)
    await vi.advanceTimersByTimeAsync(1000)
    expect(onNew).toHaveBeenCalledTimes(1)
    stop()
    vi.useRealTimers()
  })

  it('polls and reports a restart that happens before the first tick', async () => {
    vi.useFakeTimers()
    const onNew = vi.fn()
    const stop = new ReleaseWatcher('/a.js', server('/a.js', ['boot-1', 'boot-2'])).start(1000, onNew)
    await vi.advanceTimersByTimeAsync(999)
    expect(onNew).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onNew).toHaveBeenCalledTimes(1)
    stop()
    vi.useRealTimers()
  })
})
