import { mkdirSync, readFileSync, watch, type FSWatcher } from 'node:fs'
import { dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ConfigError, parseConfigWithWarnings, redact, type GlimlyConfig } from '../../shared/config'

const DEBOUNCE_MS = 300

type Listener = (config: GlimlyConfig) => void

/** The config file, reloaded on change. A broken save keeps the last valid config and sets `error()`. */
export class ConfigStore {
  readonly #file: string
  readonly #listeners = new Set<Listener>()
  #config: GlimlyConfig | null = null
  #error: string | null = null
  #watcher: FSWatcher | null = null
  #timer: NodeJS.Timeout | undefined

  constructor(file: string) {
    this.#file = file
  }

  start(): void {
    this.stop()
    const dir = dirname(this.#file)
    mkdirSync(dir, { recursive: true })
    // The directory, not the file: editors save by swapping a new file into place.
    this.#watcher = watch(dir, () => {
      clearTimeout(this.#timer)
      this.#timer = setTimeout(() => this.reload(), DEBOUNCE_MS)
    })
    this.#watcher.on('error', (error) => console.error('config watcher failed', error))
    this.reload()
  }

  stop(): void {
    clearTimeout(this.#timer)
    this.#watcher?.close()
    this.#watcher = null
  }

  reload(): void {
    let next: GlimlyConfig
    let unknownKeys: string[]
    try {
      ;({ config: next, unknownKeys } = parseConfigWithWarnings(readFileSync(this.#file, 'utf8')))
    } catch (error) {
      this.#error = this.#describe(error)
      return
    }
    this.#error = null
    if (unknownKeys.length > 0) console.warn(`config: ignoring unknown keys: ${unknownKeys.join(', ')}`)
    if (isDeepStrictEqual(next, this.#config)) return
    this.#config = next
    for (const listener of this.#listeners) this.#notify(listener, next)
  }

  current(): GlimlyConfig {
    if (!this.#config) throw new ConfigError(this.#error ?? `no config at ${this.#file}`)
    return this.#config
  }

  error(): string | null {
    return this.#error
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #notify(listener: Listener, config: GlimlyConfig): void {
    try {
      listener(config)
    } catch (error) {
      console.error(
        `config: listener failed: ${redact(error instanceof Error ? error.message : String(error))}`,
      )
    }
  }

  #describe(error: unknown): string {
    if (error instanceof ConfigError) return error.message
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' ? `no config at ${this.#file}` : `cannot read config at ${this.#file}: ${code}`
  }
}
