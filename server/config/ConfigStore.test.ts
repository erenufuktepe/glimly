import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigError } from '../../shared/config'
import { ConfigStore } from './ConfigStore'

const yaml = (units: string) => `
location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }
units: ${units}
schedule: { day: "09:00" }
`

describe('ConfigStore', () => {
  let dir: string
  let file: string
  let store: ConfigStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-config-'))
    file = join(dir, 'glimly.yaml')
    store = new ConfigStore(file)
  })

  afterEach(() => {
    store.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  it('loads a valid file on start', () => {
    writeFileSync(file, yaml('celsius'))
    store.start()

    expect(store.current().units).toBe('celsius')
    expect(store.error()).toBeNull()
  })

  it('keeps the last valid config through a bad save and recovers on the next good one', () => {
    writeFileSync(file, yaml('celsius'))
    store.start()
    const listener = vi.fn()
    store.onChange(listener)

    writeFileSync(file, 'location: { latitude: 41.88,')
    store.reload()

    expect(store.current().units).toBe('celsius')
    expect(store.error()).toContain('invalid YAML')
    expect(listener).not.toHaveBeenCalled()

    writeFileSync(file, yaml('fahrenheit'))
    store.reload()
    store.reload()

    expect(store.error()).toBeNull()
    expect(listener).toHaveBeenCalledExactlyOnceWith(store.current())
    expect(store.current().units).toBe('fahrenheit')
  })

  it('loads a file with unknown keys and logs them on each load', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    writeFileSync(file, `${yaml('celsius')}wallpaper: { blur: true }\ndisplay: { rotate: 90 }`)
    store.start()
    store.reload()

    expect(store.current().units).toBe('celsius')
    expect(store.error()).toBeNull()
    expect(warn.mock.calls).toEqual([
      ['config: ignoring unknown keys: wallpaper, display.rotate'],
      ['config: ignoring unknown keys: wallpaper, display.rotate'],
    ])
    warn.mockRestore()
  })

  it('keeps the last valid config when the file disappears', () => {
    writeFileSync(file, yaml('celsius'))
    store.start()

    rmSync(file)
    store.reload()

    expect(store.current().units).toBe('celsius')
    expect(store.error()).toBe(`no config at ${file}`)
  })

  it('throws from current() when there is no file', () => {
    store.start()

    expect(() => store.current()).toThrow(new ConfigError(`no config at ${file}`))
    expect(store.error()).toBe(`no config at ${file}`)
  })

  it('says what is wrong when the first file is invalid', () => {
    writeFileSync(file, yaml('kelvin'))
    store.start()

    expect(() => store.current()).toThrow(/units/)
  })

  it('stops calling a listener after it unsubscribes', () => {
    writeFileSync(file, yaml('celsius'))
    store.start()
    const listener = vi.fn()
    store.onChange(listener)()

    writeFileSync(file, yaml('fahrenheit'))
    store.reload()

    expect(listener).not.toHaveBeenCalled()
  })

  it('logs a listener that throws and still calls the others', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    writeFileSync(file, yaml('celsius'))
    store.start()
    const listener = vi.fn()
    store.onChange(() => {
      throw new Error('cannot fetch https://example.com/secret-token.ics')
    })
    store.onChange(listener)

    writeFileSync(file, yaml('fahrenheit'))
    store.reload()

    expect(listener).toHaveBeenCalledOnce()
    expect(log.mock.calls).toEqual([['config: listener failed: cannot fetch <link>']])
    log.mockRestore()
  })

  it('stops watching after stop() even when started twice', async () => {
    store.start()
    store.start()
    store.stop()
    const listener = vi.fn()
    store.onChange(listener)

    writeFileSync(file, yaml('celsius'))
    await new Promise((resolve) => setTimeout(resolve, 800))

    expect(listener).not.toHaveBeenCalled()
  })

  it('picks up a file that an editor swaps into place', async () => {
    store.start()
    const listener = vi.fn()
    store.onChange(listener)

    writeFileSync(join(dir, 'glimly.yaml.tmp'), yaml('celsius'))
    renameSync(join(dir, 'glimly.yaml.tmp'), file)

    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce(), { timeout: 4000 })
    expect(store.current().units).toBe('celsius')
  })
})
