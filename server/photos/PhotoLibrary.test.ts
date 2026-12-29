import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseConfig } from '../../shared/config'
import { createApp } from '../app'
import { ConfigStore } from '../config/ConfigStore'
import { displayMode } from './displayMode'
import { PhotoLibrary } from './PhotoLibrary'
import { PhotoProcessor } from './PhotoProcessor'

const jpeg = (width: number, height: number, background = '#336699') =>
  sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer()

const validYaml = `
location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }
schedule: { day: "09:00" }
display: { mode: 1280x720 }
`

describe('PhotoLibrary', () => {
  let dir: string
  let photosDir: string
  let cacheDir: string
  let outDir: string
  let processor: PhotoProcessor
  let library: PhotoLibrary
  const libraries: PhotoLibrary[] = []

  const processorFor = (maxWidth: number, maxHeight: number) =>
    new PhotoProcessor({ outDir, maxWidth, maxHeight })

  const open = (using = processor) => {
    const opened = new PhotoLibrary({ photosDir, cacheDir, processor: using })
    libraries.push(opened)
    return opened
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-library-'))
    photosDir = join(dir, 'photos')
    cacheDir = join(dir, 'cache')
    outDir = join(cacheDir, 'photos')
    mkdirSync(photosDir)
    processor = processorFor(640, 360)
    library = open()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(async () => {
    for (const opened of libraries.splice(0)) opened.stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })

  /** Writes a source photo, by default last written a minute ago: done being copied. */
  const save = (name: string, bytes: Buffer, ageMs = 60_000) => {
    const path = join(photosDir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
    const written = new Date(Date.now() - ageMs)
    utimesSync(path, written, written)
    return path
  }

  const photos = (from = library) => from.manifest().photos
  const widths = () => photos().map((photo) => photo.width)
  const outputs = () => readdirSync(outDir).filter((name) => name !== 'manifest.json')

  describe('routes', () => {
    let app: FastifyInstance

    beforeEach(async () => {
      writeFileSync(join(dir, 'glimly.yaml'), 'secret: true')
      app = createApp({
        config: new ConfigStore(join(dir, 'glimly.yaml')),
        staticDir: null,
        version: '1',
        photos: library,
      })
      save('a.jpg', await jpeg(800, 600))
      save('b.jpg', await jpeg(600, 800))
      await library.scan()
    })

    afterEach(() => app.close())

    it('serves the manifest uncached', async () => {
      const response = await app.inject('/api/photos')

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-cache')
      expect(response.json()).toEqual(library.manifest())
      expect(photos()).toHaveLength(2)
    })

    it('serves each photo as an immutable WebP', async () => {
      for (const { file } of photos()) {
        const response = await app.inject(`/photos/${file}`)

        expect(response.statusCode).toBe(200)
        expect(response.headers['content-type']).toBe('image/webp')
        expect(response.headers['cache-control']).toBe('public, max-age=604800, immutable')
        expect(response.rawPayload).toEqual(readFileSync(join(outDir, file)))
      }
    })

    it.each([
      '/photos/../config/glimly.yaml',
      '/photos/..%2F..%2Fglimly.yaml',
      '/photos/manifest.json',
      '/photos/0000000000000000.webp',
    ])('answers 404 for %s', async (url) => {
      expect((await app.inject(url)).statusCode).toBe(404)
    })

    it('answers 404 for a listed photo whose file is gone', async () => {
      const [{ file }] = photos()
      unlinkSync(join(outDir, file))

      expect((await app.inject(`/photos/${file}`)).statusCode).toBe(404)
    })
  })

  it('includes sub-folders, and ignores dot-files, the recycle bin and other files', async () => {
    save('2024/summer/a.JPG', await jpeg(100, 100))
    save('.hidden.jpg', await jpeg(101, 100))
    save('.thumbs/b.jpg', await jpeg(102, 100))
    save('#recycle/c.jpg', await jpeg(103, 100))
    save('notes.txt', Buffer.from('hello'))

    await library.scan()

    expect(widths()).toEqual([100])
  })

  it('drops a deleted source and removes its WebP', async () => {
    const gone = save('a.jpg', await jpeg(100, 100))
    save('b.jpg', await jpeg(200, 100))
    await library.scan()
    const [first, second] = photos()

    unlinkSync(gone)
    await library.scan()

    expect(photos()).toEqual([second])
    expect(existsSync(join(outDir, first.file))).toBe(false)
    expect(outputs()).toEqual([second.file])
  })

  it('lists identical sources once and keeps the WebP until the last is deleted', async () => {
    const bytes = await jpeg(100, 100)
    const copy = save('a.jpg', bytes)
    save('b.jpg', bytes)
    await library.scan()
    expect(photos()).toHaveLength(1)

    unlinkSync(copy)
    await library.scan()

    expect(photos()).toHaveLength(1)
    expect(outputs()).toEqual([photos()[0].file])
  })

  it('leaves a file that is still being copied until it is 10 s old', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    save('a.jpg', await jpeg(100, 100), 0)

    await library.scan()
    expect(photos()).toEqual([])

    vi.setSystemTime(Date.now() + 11_000)
    await library.scan()

    expect(widths()).toEqual([100])
  })

  it('scans again by itself once a file it left has settled', async () => {
    save('a.jpg', await jpeg(100, 100), 9_500)

    await library.scan()
    expect(photos()).toEqual([])

    await vi.waitFor(() => expect(widths()).toEqual([100]), { timeout: 3000 })
  })

  it('does not wait for a file dated in the future', async () => {
    save('a.jpg', await jpeg(100, 100), -86_400_000)

    await library.scan()

    expect(widths()).toEqual([100])
  })

  it('keeps showing a photo while its file is being rewritten', async () => {
    const path = save('a.jpg', await jpeg(100, 100))
    await library.scan()
    const before = photos()

    utimesSync(path, new Date(), new Date())
    await library.scan()

    expect(photos()).toEqual(before)
    expect(outputs()).toEqual([before[0].file])
  })

  it('leaves out a corrupt file, and lists it once it is fixed', async () => {
    save('bad.jpg', Buffer.from('not a photo'))
    save('good.jpg', await jpeg(100, 100))

    await library.scan()

    expect(widths()).toEqual([100])
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('bad.jpg'))

    save('bad.jpg', await jpeg(200, 100))
    await library.scan()

    expect(widths()).toEqual([200, 100])
  })

  it('serves the manifest of the last run before any scan finishes', async () => {
    save('a.jpg', await jpeg(100, 100))
    await library.scan()
    const before = photos()

    const restarted = open()
    const scanned = restarted.start()

    expect(photos(restarted)).toEqual(before)
    await scanned
    expect(photos(restarted)).toEqual(before)
  })

  it('rebuilds the cache when the last run was for another screen size', async () => {
    save('a.jpg', await jpeg(800, 600))
    await library.scan()

    const restarted = open(processorFor(320, 180))
    const scanned = restarted.start()

    expect(photos(restarted)).toEqual([])
    await scanned
    expect(photos(restarted)).toMatchObject([{ width: 240, height: 180 }])
  })

  describe('the screen size at boot', () => {
    const brokenConfig = () => {
      writeFileSync(join(dir, 'glimly.yaml'), 'location: {')
      const config = new ConfigStore(join(dir, 'glimly.yaml'))
      config.reload()
      return config
    }

    it('keeps the cache of the last run while there is no valid config', async () => {
      save('a.jpg', await jpeg(800, 600))
      await library.scan()
      const before = photos()

      const mode = displayMode(brokenConfig(), cacheDir)
      const [width, height] = mode.split('x').map(Number)
      const restarted = open(processorFor(width, height))
      await restarted.start()

      expect(mode).toBe('640x360')
      expect(photos(restarted)).toEqual(before)
      expect(outputs()).toEqual([before[0].file])
    })

    it('is the configured one when the config is valid', async () => {
      save('a.jpg', await jpeg(100, 100))
      await library.scan()
      const config = { current: () => parseConfig(validYaml) }

      expect(displayMode(config, cacheDir)).toBe('1280x720')
    })

    it.each([
      ['there is no manifest', null],
      ['the manifest is unreadable', '{"size": '],
      ['the manifest holds no usable size', '{"size": "big"}'],
    ])('is the default when there is no valid config and %s', (_when, manifest) => {
      if (manifest !== null) {
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, 'manifest.json'), manifest)
      }

      expect(displayMode(brokenConfig(), cacheDir)).toBe('2560x1440')
    })
  })

  it('starts over from an unreadable manifest', async () => {
    save('a.jpg', await jpeg(100, 100))
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'manifest.json'), '{"photos": [')

    await library.start()

    expect(widths()).toEqual([100])
  })

  it('notices a photo added while it runs', async () => {
    await library.start()

    save('new/a.jpg', await jpeg(100, 100))

    await vi.waitFor(() => expect(widths()).toEqual([100]), { timeout: 8000 })
  }, 10_000)

  it('keeps the library when the photos folder cannot be read', async () => {
    save('a.jpg', await jpeg(100, 100))
    await library.scan()
    rmSync(photosDir, { recursive: true })

    await expect(library.scan()).rejects.toThrow('ENOENT')

    expect(widths()).toEqual([100])
    expect(outputs()).toHaveLength(1)
  })

  it('processes one photo at a time, and runs overlapping scans as one more', async () => {
    save('a.jpg', await jpeg(100, 100))
    save('b.jpg', await jpeg(200, 100))
    const late = await jpeg(300, 100)
    let running = 0
    let most = 0
    const overlapping: Promise<void>[] = []
    const original = processor.process.bind(processor)
    const process = vi.spyOn(processor, 'process').mockImplementation(async (path) => {
      most = Math.max(most, ++running)
      // Added after the folder was listed: only a further scan can see it.
      if (overlapping.length === 0) {
        save('c.jpg', late)
        overlapping.push(library.scan(), library.scan())
      }
      try {
        return await original(path)
      } finally {
        running--
      }
    })

    await library.scan()
    await Promise.all(overlapping)

    expect(most).toBe(1)
    expect(process).toHaveBeenCalledTimes(3)
    expect(widths()).toEqual([100, 200, 300])
  })

  it('does not process unchanged files again, not even after a restart', async () => {
    save('a.jpg', await jpeg(100, 100))
    save('2024/b.jpg', await jpeg(200, 100))
    await library.scan()
    const before = photos()
    const process = vi.spyOn(processor, 'process')

    await library.scan()
    const restarted = open()
    await restarted.start()

    expect(process).not.toHaveBeenCalled()
    expect(photos()).toEqual(before)
    expect(photos(restarted)).toEqual(before)
  })

  it.each([
    ['size', 60_000, 200],
    ['time', 30_000, 100],
  ])('processes a file again when its %s changes', async (_what, ageMs, width) => {
    const path = save('a.jpg', await jpeg(100, 100))
    const { mtime } = statSync(path)
    await library.scan()
    const process = vi.spyOn(processor, 'process')

    save('a.jpg', await jpeg(width, 100), ageMs)
    if (width !== 100) utimesSync(path, mtime, mtime)
    await library.scan()

    expect(process).toHaveBeenCalledTimes(1)
    expect(widths()).toEqual([width])
  })

  it('makes a missing output again', async () => {
    save('a.jpg', await jpeg(100, 100))
    await library.scan()
    const [{ file }] = photos()
    unlinkSync(join(outDir, file))

    await library.scan()

    expect(outputs()).toEqual([file])
  })

  it('lists photos as they become ready, before the scan is done', async () => {
    save('a.jpg', await jpeg(100, 100))
    save('b.jpg', await jpeg(200, 100))
    save('c.jpg', await jpeg(300, 100))
    const gates: (() => void)[] = []
    const original = processor.process.bind(processor)
    vi.spyOn(processor, 'process').mockImplementation(async (path) => {
      await new Promise<void>((open) => gates.push(open))
      return original(path)
    })
    let done = false
    const scanned = library.scan().then(() => {
      done = true
    })

    for (const expected of [[100], [100, 200]]) {
      await vi.waitFor(() => expect(gates).toHaveLength(expected.length))
      gates[expected.length - 1]()
      await vi.waitFor(() => expect(widths()).toEqual(expected))
      expect(library.fileFor(photos()[0].file)).not.toBeNull()
    }
    expect(done).toBe(false)

    await vi.waitFor(() => expect(gates).toHaveLength(3))
    gates[2]()
    await scanned
    expect(widths()).toEqual([100, 200, 300])
  })

  it('gives photos new file names at a new screen size', async () => {
    save('a.jpg', await jpeg(800, 600))
    await library.scan()
    const [before] = photos()

    await library.reset(processorFor(320, 180))
    const [after] = photos()

    expect(before.file).toBe(`${before.id}-640x360.webp`)
    expect(after).toMatchObject({ id: before.id, file: `${before.id}-320x180.webp` })
    expect(library.fileFor(before.file)).toBeNull()
  })

  it('prunes leftovers of interrupted writes and outputs with no source', async () => {
    save('a.jpg', await jpeg(100, 100))
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'deadbeefdeadbeef.webp'), 'orphan')
    writeFileSync(join(outDir, 'deadbeefdeadbeef.webp.1234.tmp'), 'half')

    await library.scan()

    expect(outputs()).toEqual([photos()[0].file])
  })

  it('rebuilds every photo at the new size on reset', async () => {
    save('a.jpg', await jpeg(800, 600))
    await library.scan()

    await library.reset(processorFor(320, 180))

    expect(photos()).toMatchObject([{ width: 240, height: 180 }])
    const out = await sharp(readFileSync(join(outDir, photos()[0].file))).metadata()
    expect(out.width).toBe(240)
  })

  it('applies a reset asked for in the middle of a scan', async () => {
    save('a.jpg', await jpeg(800, 600))
    save('b.jpg', await jpeg(400, 300))

    const scanned = library.scan()
    await library.reset(processorFor(320, 180))
    await scanned

    expect(widths()).toEqual([240, 240])
    expect(outputs()).toHaveLength(2)
  })
})
