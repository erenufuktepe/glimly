import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import exifr from 'exifr'
import sharp from 'sharp'
import { decodeHeic } from './heicWorker'

export const SUPPORTED = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']

const HEIC = ['.heic', '.heif']

export interface ProcessedPhoto {
  id: string
  file: string
  width: number
  height: number
  taken_at: string | null
}

/** Makes a screen-sized WebP of a source photo, named after the source's bytes and that size. */
export class PhotoProcessor {
  readonly #outDir: string
  readonly #maxWidth: number
  readonly #maxHeight: number

  constructor(opts: { outDir: string; maxWidth: number; maxHeight: number }) {
    this.#outDir = opts.outDir
    this.#maxWidth = opts.maxWidth
    this.#maxHeight = opts.maxHeight
  }

  get outDir(): string {
    return this.#outDir
  }

  /** The screen size outputs are made to fit, as in `display.mode`. */
  get size(): string {
    return `${this.#maxWidth}x${this.#maxHeight}`
  }

  /** Rejects for a file it cannot read in full: one that is corrupt, or still being copied. */
  async process(sourcePath: string): Promise<ProcessedPhoto> {
    const bytes = await readFile(sourcePath)
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
    // The size is in the name: a URL is cached for good, so it must not stand for two sizes.
    const file = `${id}-${this.size}.webp`
    const out = join(this.#outDir, file)
    // An output that cannot be read, say emptied by a power cut, is made again.
    let size = existsSync(out) ? await dimensions(out).catch(() => undefined) : undefined
    if (!size) {
      await rm(out, { force: true })
      await this.#resize(sourcePath, bytes, out)
      size = await dimensions(out)
    }
    const { width, height } = size
    return { id, file, width, height, taken_at: await takenAt(sourcePath, bytes) }
  }

  async #resize(sourcePath: string, bytes: Buffer, out: string): Promise<void> {
    const image = HEIC.includes(extname(sourcePath).toLowerCase()) ? await openHeic(bytes) : sharp(bytes)
    await mkdir(this.#outDir, { recursive: true })
    // Swapped into place: a half-written file would pass for a finished one on the next scan.
    const partial = `${out}.${randomUUID()}.tmp`
    try {
      await image
        .rotate()
        .resize({ width: this.#maxWidth, height: this.#maxHeight, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(partial)
      await rename(partial, out)
    } finally {
      await rm(partial, { force: true })
    }
  }
}

/** From memory: libvips holds a file it opened by path, and Windows then refuses to delete it. */
async function dimensions(file: string) {
  const { width, height } = await sharp(await readFile(file)).metadata()
  return { width, height }
}

/** sharp's prebuilt binaries cannot decode HEVC. The decoded pixels are already upright. */
async function openHeic(bytes: Buffer) {
  const { width, height, data } = await decodeHeic(bytes)
  return sharp(data, { raw: { width, height, channels: 4 } })
}

/** When the camera says the photo was taken, else when the file was last written. */
async function takenAt(sourcePath: string, bytes: Buffer): Promise<string> {
  const taken = await exifDate(bytes)
  return (taken ?? (await stat(sourcePath)).mtime).toISOString()
}

async function exifDate(bytes: Buffer): Promise<Date | undefined> {
  try {
    const tags: { DateTimeOriginal?: unknown } | undefined = await exifr.parse(bytes, ['DateTimeOriginal'])
    const date = tags?.DateTimeOriginal
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : undefined
  } catch {
    return undefined // no EXIF, or a format exifr does not read (WebP)
  }
}
