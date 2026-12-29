import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { HeadlineItem, HeadlinesResponse } from '../../shared/api'
import { redact, type GlimlyConfig } from '../../shared/config'
import type { ConfigStore } from '../config/ConfigStore'
import { fetchText, type Fetch } from '../http'
import { pruneCache } from '../pruneCache'
import { parseFeed } from './parseFeed'

const INTERVAL_MS = 30 * 60_000
const MAX_BYTES = 5 * 1024 * 1024

export interface HeadlineSource {
  headlines(): HeadlinesResponse
}

/** A feed's last good parse. */
interface Feed {
  items: HeadlineItem[]
  /** Hash of what the cache file holds, or null before a successful write. */
  savedHash: string | null
}

/** Polls the configured feeds and keeps each one's last good items, in memory and on disk. */
export class HeadlineService implements HeadlineSource {
  readonly #config: ConfigStore
  readonly #dir: string
  readonly #fetch: Fetch | undefined
  readonly #intervalMs: number
  /** By URL. */
  readonly #feeds = new Map<string, Feed>()
  #timer: NodeJS.Timeout | undefined
  #unsubscribe: (() => void) | undefined
  #running: Promise<void> | undefined
  #again = false

  constructor(opts: { config: ConfigStore; cacheDir: string; fetchImpl?: Fetch; intervalMs?: number }) {
    this.#config = opts.config
    this.#dir = join(opts.cacheDir, 'feeds')
    this.#fetch = opts.fetchImpl
    this.#intervalMs = opts.intervalMs ?? INTERVAL_MS
  }

  /** The cached feeds are loaded before this returns; the promise is for the first fetch. */
  start(): Promise<void> {
    this.stop()
    const poll = () => {
      void this.refresh().catch((error: unknown) => console.error(`headlines: ${message(error)}`))
    }
    this.#timer = setInterval(poll, this.#intervalMs)
    this.#unsubscribe = this.#config.onChange(poll)
    return this.refresh()
  }

  stop(): void {
    clearInterval(this.#timer)
    this.#unsubscribe?.()
  }

  /**
   * One refresh runs at a time, so a slow older answer never replaces a newer one. Asked for while one
   * runs, exactly one more follows it, and the promise covers that one too.
   */
  refresh(): Promise<void> {
    this.#again = true
    this.#running ??= this.#drain()
    return this.#running
  }

  headlines(): HeadlinesResponse {
    const { headlines } = this.#config.current()
    const items = [...new Set(headlines?.feeds)].flatMap((url) => this.#feeds.get(url)?.items ?? [])
    // ISO dates sort as text.
    items.sort((a, b) => b.published.localeCompare(a.published))
    return { items: items.slice(0, headlines?.count) }
  }

  async #drain(): Promise<void> {
    try {
      while (this.#again) {
        this.#again = false
        await this.#refreshOnce()
      }
    } finally {
      this.#running = undefined
    }
  }

  async #refreshOnce(): Promise<void> {
    let config: GlimlyConfig
    try {
      config = this.#config.current()
    } catch {
      return // no valid config yet: `/api/settings` reports why
    }
    const urls = new Set(config.headlines?.feeds)
    for (const url of this.#feeds.keys()) if (!urls.has(url)) this.#feeds.delete(url)
    for (const url of urls) this.#load(url)
    try {
      pruneCache(
        this.#dir,
        '.json',
        [...urls].map((url) => basename(this.#file(url))),
      )
    } catch (error) {
      console.error(`headlines: ${message(error)}`)
    }

    await Promise.all([...urls].map((url) => this.#poll(url)))
  }

  #load(url: string): void {
    if (this.#feeds.has(url)) return
    try {
      const json = readFileSync(this.#file(url), 'utf8')
      const { items } = JSON.parse(json) as { items: HeadlineItem[] }
      if (!Array.isArray(items)) throw new Error('unreadable cache')
      this.#feeds.set(url, { items, savedHash: sha256(json) })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logFailure(url, error)
    }
  }

  async #poll(url: string): Promise<void> {
    try {
      const parsed = parseFeed(await fetchText(url, this.#fetch, { maxBytes: MAX_BYTES }))
      const json = JSON.stringify(parsed)
      const hash = sha256(json)
      const savedHash = this.#feeds.get(url)?.savedHash ?? null
      if (hash === savedHash) return
      const feed: Feed = { items: parsed.items, savedHash }
      this.#feeds.set(url, feed)
      // Swapped into place: a power cut must not leave half a file.
      const file = this.#file(url)
      mkdirSync(this.#dir, { recursive: true })
      writeFileSync(`${file}.tmp`, json)
      renameSync(`${file}.tmp`, file)
      feed.savedHash = hash
    } catch (error) {
      logFailure(url, error)
    }
  }

  #file(url: string): string {
    return join(this.#dir, `${sha256(url).slice(0, 16)}.json`)
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const message = (error: unknown) => redact(error instanceof Error ? error.message : String(error))

/** A feed link is a secret: the log names its host only. */
function logFailure(url: string, error: unknown): void {
  console.error(`headline feed ${new URL(url).host || 'local file'} failed: ${message(error)}`)
}
