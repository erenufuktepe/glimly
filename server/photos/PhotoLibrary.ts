import { readFileSync, watch, type Dirent, type FSWatcher } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { SUPPORTED, type PhotoProcessor, type ProcessedPhoto } from './PhotoProcessor'

const RESCAN_MS = 15 * 60_000
const DEBOUNCE_MS = 2_000
/** A file written more recently than this may still be copying. */
const SETTLE_MS = 10_000

export interface PhotoSource {
  manifest(): { photos: ProcessedPhoto[] }
  /** The path of a photo in the manifest, or null for any other name. */
  fileFor(name: string): string | null
}

/** A source file as it was when it was processed, and what came of it. */
interface Source {
  size: number
  mtimeMs: number
  photo: ProcessedPhoto
}

/** What `manifest.json` holds. */
interface Saved {
  /** The screen size the photos were made for. */
  size: string
  photos: ProcessedPhoto[]
  /** By path under the photos folder. */
  sources: Record<string, { size: number; mtimeMs: number; id: string }>
}

const manifestIn = (cacheDir: string) => join(cacheDir, 'photos', 'manifest.json')

/** The screen size the cache was last made for, or null if it does not say. */
export function savedSize(cacheDir: string): string | null {
  try {
    const { size } = JSON.parse(readFileSync(manifestIn(cacheDir), 'utf8')) as Saved
    return /^\d+x\d+$/.test(size) ? size : null
  } catch {
    return null // no manifest, or one that `#load` will report
  }
}

/** Keeps a screen-sized copy of every photo in a folder, and the list of them. */
export class PhotoLibrary implements PhotoSource {
  readonly #photosDir: string
  readonly #manifestFile: string
  readonly #rescanMs: number
  #processor: PhotoProcessor
  /** Set by `reset()`, taken over by the scan loop. */
  #nextProcessor: PhotoProcessor | null = null
  #photos: ProcessedPhoto[] = []
  /** By source path: an unchanged file is not read again. */
  #sources = new Map<string, Source>()
  #saved = ''
  #scanning: Promise<void> | null = null
  #again = false
  #stopped = false
  #watcher: FSWatcher | null = null
  #rescan: NodeJS.Timeout | undefined
  #debounce: NodeJS.Timeout | undefined
  #settle: NodeJS.Timeout | undefined

  constructor(opts: { photosDir: string; cacheDir: string; processor: PhotoProcessor; rescanMs?: number }) {
    this.#photosDir = opts.photosDir
    this.#manifestFile = manifestIn(opts.cacheDir)
    this.#processor = opts.processor
    this.#rescanMs = opts.rescanMs ?? RESCAN_MS
  }

  /** The last manifest is loaded before this returns; the promise is for the first scan. */
  start(): Promise<void> {
    this.stop()
    this.#stopped = false
    this.#load()
    this.#rescan = setInterval(() => this.#scanLogged(), this.#rescanMs)
    return mkdir(this.#photosDir, { recursive: true }).then(() => {
      if (!this.#stopped) this.#watch()
      return this.scan()
    })
  }

  stop(): void {
    this.#stopped = true
    clearInterval(this.#rescan)
    clearTimeout(this.#debounce)
    clearTimeout(this.#settle)
    this.#watcher?.close()
    this.#watcher = null
  }

  /** Asked for while a scan runs, it is one more scan after that one, not a second one beside it. */
  scan(): Promise<void> {
    if (this.#scanning) this.#again = true
    else this.#scanning = this.#scanUntilCurrent()
    return this.#scanning
  }

  /** For a new screen size: outputs are reused whatever their size, so all of them go first. */
  reset(processor: PhotoProcessor): Promise<void> {
    this.#nextProcessor = processor
    return this.scan()
  }

  manifest(): { photos: ProcessedPhoto[] } {
    return { photos: this.#photos }
  }

  fileFor(name: string): string | null {
    const listed = this.#photos.some((photo) => photo.file === name)
    return listed ? join(this.#processor.outDir, name) : null
  }

  async #scanUntilCurrent(): Promise<void> {
    try {
      do {
        this.#again = false
        if (this.#nextProcessor) await this.#clear(this.#nextProcessor)
        await this.#scanOnce()
      } while (this.#again && !this.#stopped)
    } finally {
      this.#scanning = null
    }
  }

  async #clear(processor: PhotoProcessor): Promise<void> {
    this.#photos = []
    this.#sources.clear()
    this.#saved = ''
    await rm(this.#processor.outDir, { recursive: true, force: true })
    this.#processor = processor
    // Cleared last, so a failed removal is tried again; a newer `reset()` stays pending.
    if (this.#nextProcessor === processor) this.#nextProcessor = null
  }

  async #scanOnce(): Promise<void> {
    clearTimeout(this.#settle)
    const sources = new Map<string, Source>()
    let settlesIn: number | undefined

    for (const path of await this.#list(this.#photosDir)) {
      // What is left of this scan would be thrown away.
      if (this.#stopped || this.#nextProcessor) return
      try {
        const { size, mtimeMs } = await stat(path)
        const known = this.#sources.get(path)
        if (known && known.size === size && known.mtimeMs === mtimeMs && (await this.#made(known.photo))) {
          sources.set(path, known)
          continue
        }
        // A date far in the future is a wrong camera clock, not a copy in progress.
        const age = Date.now() - mtimeMs
        if (Math.abs(age) < SETTLE_MS) {
          settlesIn = Math.min(settlesIn ?? Infinity, SETTLE_MS - age)
          if (known) sources.set(path, known)
          continue
        }
        const photo = await this.#processor.process(path)
        sources.set(path, { size, mtimeMs, photo })
        this.#add(photo)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        console.error(`photo "${relative(this.#photosDir, path)}" skipped: ${reason}`)
      }
    }
    if (this.#stopped || this.#nextProcessor) return

    await this.#publish(sources)
    if (settlesIn !== undefined) this.#settle = setTimeout(() => this.#scanLogged(), settlesIn)
  }

  /** Lists a photo as soon as it is ready. Only a finished scan takes any away. */
  #add(photo: ProcessedPhoto): void {
    if (!this.#photos.some(({ id }) => id === photo.id)) this.#photos = [...this.#photos, photo]
  }

  /** Whether the output of an earlier scan is still there, and not emptied by a power cut. */
  #made(photo: ProcessedPhoto): Promise<boolean> {
    return stat(join(this.#processor.outDir, photo.file)).then(
      ({ size }) => size > 0,
      () => false,
    )
  }

  /** The supported files under `dir`, in a stable order. Throws only if the photos folder cannot be read. */
  async #list(dir: string): Promise<string[]> {
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (dir === this.#photosDir) throw error
      console.error(`photos: cannot read a folder: ${(error as Error).message}`)
      return []
    }
    const found: string[] = []
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === '#recycle') continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) found.push(...(await this.#list(path)))
      else if (entry.isFile() && SUPPORTED.includes(extname(entry.name).toLowerCase())) found.push(path)
    }
    return found
  }

  /** The manifest goes first, so that it never lists a file that is already deleted. */
  async #publish(sources: Map<string, Source>): Promise<void> {
    const byId = new Map<string, ProcessedPhoto>()
    for (const { photo } of sources.values()) if (!byId.has(photo.id)) byId.set(photo.id, photo)
    this.#sources = sources
    this.#photos = [...byId.values()]

    const { outDir, size } = this.#processor
    const index = [...sources].map(([path, { size, mtimeMs, photo }]) => {
      return [relative(this.#photosDir, path), { size, mtimeMs, id: photo.id }] as const
    })
    const saved: Saved = { size, photos: this.#photos, sources: Object.fromEntries(index) }
    const text = JSON.stringify(saved)
    // Written only when it changes: the cache is on an SD card.
    if (text !== this.#saved) {
      await mkdir(join(this.#manifestFile, '..'), { recursive: true })
      await writeFile(`${this.#manifestFile}.tmp`, text)
      await rename(`${this.#manifestFile}.tmp`, this.#manifestFile)
      this.#saved = text
    }

    const kept = new Set(this.#photos.map((photo) => photo.file))
    for (const name of await readdir(outDir).catch(() => [])) {
      if (name.endsWith('.tmp') || (name.endsWith('.webp') && !kept.has(name))) {
        await rm(join(outDir, name), { force: true })
      }
    }
  }

  #load(): void {
    try {
      const text = readFileSync(this.#manifestFile, 'utf8')
      const { size, photos, sources } = JSON.parse(text) as Saved
      // Made for another screen size: the next scan starts over.
      if (size !== this.#processor.size) {
        this.#nextProcessor = this.#processor
        return
      }
      this.#photos = photos.filter((photo) => typeof photo.file === 'string')
      const byId = new Map(this.#photos.map((photo) => [photo.id, photo]))
      for (const [path, { id, ...seen }] of Object.entries(sources)) {
        const photo = byId.get(id)
        if (photo) this.#sources.set(join(this.#photosDir, path), { ...seen, photo })
      }
      this.#saved = text
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(`photos: ignoring the saved manifest: ${(error as Error).message}`)
      }
    }
  }

  /** The rescan timer covers for a watcher that cannot be set up or fails. */
  #watch(): void {
    const failed = (error: unknown) => console.error('photos watcher failed', error)
    try {
      this.#watcher = watch(this.#photosDir, { recursive: true }, () => {
        clearTimeout(this.#debounce)
        this.#debounce = setTimeout(() => this.#scanLogged(), DEBOUNCE_MS)
      })
      this.#watcher.on('error', failed)
    } catch (error) {
      failed(error)
    }
  }

  #scanLogged(): void {
    void this.scan().catch((error: unknown) => console.error('photos: scan failed', error))
  }
}
