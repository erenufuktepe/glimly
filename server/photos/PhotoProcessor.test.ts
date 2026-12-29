import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PhotoProcessor, SUPPORTED } from './PhotoProcessor'

const HEIC = fileURLToPath(new URL('./fixtures/two-tone.heic', import.meta.url))

const image = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })

describe('PhotoProcessor', () => {
  let dir: string
  let outDir: string
  let processor: PhotoProcessor

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glimly-photos-'))
    outDir = join(dir, 'out')
    processor = new PhotoProcessor({ outDir, maxWidth: 2560, maxHeight: 1440 })
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const save = (name: string, bytes: Buffer) => {
    const path = join(dir, name)
    writeFileSync(path, bytes)
    return path
  }

  it('lists the formats it takes', () => {
    expect(SUPPORTED).toEqual(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'])
  })

  it('shrinks a large photo to fit the screen', async () => {
    const source = save('large.jpg', await image(4000, 3000).jpeg().toBuffer())

    const photo = await processor.process(source)

    expect(photo).toMatchObject({ width: 1920, height: 1440, file: `${photo.id}-2560x1440.webp` })
    expect(photo.id).toMatch(/^[0-9a-f]{16}$/)
    const out = await sharp(readFileSync(join(outDir, photo.file))).metadata()
    expect(out).toMatchObject({ format: 'webp', width: 1920, height: 1440 })
  })

  it('turns a photo the way its EXIF orientation says', async () => {
    const bytes = await image(800, 600).jpeg().withMetadata({ orientation: 6 }).toBuffer()

    const photo = await processor.process(save('portrait.jpg', bytes))

    expect(photo).toMatchObject({ width: 600, height: 800 })
  })

  it('does not enlarge a small image', async () => {
    const photo = await processor.process(save('small.png', await image(300, 200).png().toBuffer()))

    expect(photo).toMatchObject({ width: 300, height: 200 })
  })

  it('does not write again for bytes it has already processed', async () => {
    const bytes = await image(3000, 2000).jpeg().toBuffer()
    const first = await processor.process(save('a.jpg', bytes))
    const out = join(outDir, first.file)
    const longAgo = new Date('2020-01-01T00:00:00Z')
    utimesSync(out, longAgo, longAgo)

    const second = await processor.process(save('b.jpg', bytes))

    expect(second).toMatchObject({ id: first.id, width: first.width, height: first.height })
    expect(statSync(out).mtime).toEqual(longAgo)
  })

  it('rebuilds an output it cannot read, such as one emptied by a power cut', async () => {
    const source = save('a.jpg', await image(300, 200).jpeg().toBuffer())
    const first = await processor.process(source)
    writeFileSync(join(outDir, first.file), '')

    const second = await processor.process(source)

    expect(second).toEqual(first)
    expect(statSync(join(outDir, first.file)).size).toBeGreaterThan(0)
  })

  it('takes taken_at from the EXIF DateTimeOriginal', async () => {
    const bytes = await image(100, 100)
      .jpeg()
      .withExif({ IFD2: { DateTimeOriginal: '2024:07:04 15:30:00' } })
      .toBuffer()

    const photo = await processor.process(save('dated.jpg', bytes))

    // EXIF has no zone: the camera's wall time is read as the device's.
    expect(photo.taken_at).toBe(new Date(2024, 6, 4, 15, 30, 0).toISOString())
  })

  it.each(['jpeg', 'webp'] as const)('falls back to the file time for a %s with no EXIF', async (format) => {
    const source = save(`undated.${format}`, await image(100, 100)[format]().toBuffer())
    const modified = new Date('2023-03-02T01:00:00Z')
    utimesSync(source, modified, modified)

    const photo = await processor.process(source)

    expect(photo.taken_at).toBe('2023-03-02T01:00:00.000Z')
  })

  it('reads an iPhone HEIC, whatever the case of its extension', async () => {
    const small = new PhotoProcessor({ outDir, maxWidth: 320, maxHeight: 320 })
    const source = join(dir, 'IMG_0001.HEIC')
    copyFileSync(HEIC, source)

    const photo = await small.process(source)

    expect(photo).toMatchObject({ width: 320, height: 240 })
    const { data, info } = await sharp(readFileSync(join(outDir, photo.file)))
      .raw()
      .toBuffer({ resolveWithObject: true })
    const pixel = (x: number) => [...data.subarray((120 * info.width + x) * info.channels).subarray(0, 3)]
    const [left, right] = [pixel(80), pixel(240)]
    expect(left[0]).toBeGreaterThan(left[2] + 100)
    expect(right[2]).toBeGreaterThan(right[0] + 100)
  })

  it.each(['noise.jpg', 'noise.heic'])('rejects random bytes named %s', async (name) => {
    await expect(processor.process(save(name, randomBytes(4096)))).rejects.toThrow()
  })

  it.each(['jpg', 'png', 'heic'])('rejects a half-copied %s and leaves nothing behind', async (ext) => {
    const whole = {
      jpg: () =>
        sharp(randomBytes(400 * 300 * 3), { raw: { width: 400, height: 300, channels: 3 } })
          .jpeg()
          .toBuffer(),
      png: () =>
        sharp(randomBytes(400 * 300 * 3), { raw: { width: 400, height: 300, channels: 3 } })
          .png()
          .toBuffer(),
      heic: async () => readFileSync(HEIC),
    }[ext]!
    const bytes = await whole()

    await expect(
      processor.process(save(`part.${ext}`, bytes.subarray(0, bytes.length / 2))),
    ).rejects.toThrow()

    expect(existsSync(outDir) ? readdirSync(outDir) : []).toEqual([])
  })
})
