import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { AgendaEvent, AgendaResponse } from '../../shared/api'
import { redact, type GlimlyConfig } from '../../shared/config'
import type { ConfigStore } from '../config/ConfigStore'
import { fetchText, type Fetch } from '../http'
import { pruneCache } from '../pruneCache'
import { expandIcs, wallToUtc, type Occurrence } from './expand'

export const DEFAULT_DAYS = 14

const INTERVAL_MS = 5 * 60_000
const MAX_BYTES = 20 * 1024 * 1024

/** Before this, a birth year is a placeholder: iCloud writes an unknown one as 1604. */
const FIRST_BIRTH_YEAR = 1900

export interface AgendaSource {
  agenda(days: number, now?: Date): AgendaResponse
}

type Calendar = GlimlyConfig['calendars'][number]

/** A calendar's last good ICS text, and what it expanded to. */
interface Feed {
  /** Of the text without its `DTSTAMP`s: see `contentHash`. */
  hash: string
  text: string
  /** Keyed by timezone, window start day and days: expanding an old series is slow. */
  expansions: Map<string, Occurrence[]>
}

/** Polls the configured calendar links and keeps each one's last good text, in memory and on disk. */
export class CalendarService implements AgendaSource {
  readonly #config: ConfigStore
  readonly #dir: string
  readonly #fetch: Fetch | undefined
  readonly #intervalMs: number
  /** By URL. */
  readonly #feeds = new Map<string, Feed>()
  /** By URL, the hash of what the cache file holds. */
  readonly #saved = new Map<string, string>()
  /** By URL, when its text was last read: fetched, or the cache file's time after a restart. */
  readonly #checked = new Map<string, number>()
  #timer: NodeJS.Timeout | undefined
  #unsubscribe: (() => void) | undefined

  constructor(opts: { config: ConfigStore; cacheDir: string; fetchImpl?: Fetch; intervalMs?: number }) {
    this.#config = opts.config
    this.#dir = join(opts.cacheDir, 'calendars')
    this.#fetch = opts.fetchImpl
    this.#intervalMs = opts.intervalMs ?? INTERVAL_MS
  }

  /** The cached calendars are loaded before this returns; the promise is for the first fetch. */
  start(): Promise<void> {
    this.stop()
    const poll = () => {
      void this.refresh().catch((error: unknown) => console.error(`calendars: ${message(error)}`))
    }
    this.#timer = setInterval(poll, this.#intervalMs)
    this.#unsubscribe = this.#config.onChange(poll)
    return this.refresh()
  }

  stop(): void {
    clearInterval(this.#timer)
    this.#unsubscribe?.()
  }

  async refresh(): Promise<void> {
    let config: GlimlyConfig
    try {
      config = this.#config.current()
    } catch {
      return // no valid config yet: `/api/settings` reports why
    }
    const { calendars, location } = config

    const urls = new Set(calendars.map((calendar) => calendar.url))
    for (const url of this.#feeds.keys()) {
      if (urls.has(url)) continue
      this.#feeds.delete(url)
      this.#saved.delete(url)
      this.#checked.delete(url)
    }
    for (const calendar of calendars) this.#load(calendar, location.timezone)
    try {
      pruneCache(
        this.#dir,
        '.ics',
        [...urls].map((url) => basename(this.#file(url))),
      )
    } catch (error) {
      console.error(`calendars: ${message(error)}`)
    }

    await Promise.all(calendars.map((calendar) => this.#poll(calendar, location.timezone)))
  }

  agenda(days: number, now = new Date()): AgendaResponse {
    const { calendars, location } = this.#config.current()
    const zone = location.timezone
    const events = calendars.flatMap((calendar) => {
      const feed = this.#feeds.get(calendar.url)
      if (!feed) return []
      const id = sha256(calendar.url).slice(0, 8)
      return this.#expand(calendar.name, feed, zone, days, now).map((o) => toEvent(o, calendar, id, zone))
    })
    events.sort((a, b) => startMs(a, zone) - startMs(b, zone) || Number(b.allDay) - Number(a.allDay))
    const checked = calendars.flatMap((calendar) => this.#checked.get(calendar.url) ?? [])
    return { events, checkedAt: checked.length ? new Date(Math.min(...checked)).toISOString() : null }
  }

  #load(calendar: Calendar, zone: string): void {
    if (this.#feeds.has(calendar.url)) return
    try {
      const file = this.#file(calendar.url)
      this.#accept(calendar, readFileSync(file, 'utf8'), zone)
      this.#saved.set(calendar.url, this.#feeds.get(calendar.url)!.hash)
      this.#checked.set(calendar.url, statSync(file).mtimeMs)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logFailure(calendar, error)
    }
  }

  async #poll(calendar: Calendar, zone: string): Promise<void> {
    try {
      const text = await fetchText(calendar.url, this.#fetch, { maxBytes: MAX_BYTES })
      this.#accept(calendar, text, zone)
      this.#checked.set(calendar.url, Date.now())
      const { hash } = this.#feeds.get(calendar.url)!
      if (this.#saved.get(calendar.url) === hash) return
      // Swapped into place: a power cut must not leave half a calendar.
      const file = this.#file(calendar.url)
      mkdirSync(this.#dir, { recursive: true })
      writeFileSync(`${file}.tmp`, text)
      renameSync(`${file}.tmp`, file)
      // Only now: a failed write is tried again on the next poll.
      this.#saved.set(calendar.url, hash)
    } catch (error) {
      logFailure(calendar, error)
    }
  }

  /** Takes over `text` if its content is new. Throws, keeping the last good one, if it will not expand. */
  #accept(calendar: Calendar, text: string, zone: string): void {
    const hash = contentHash(text)
    if (this.#feeds.get(calendar.url)?.hash === hash) return
    const feed: Feed = { hash, text, expansions: new Map() }
    this.#expand(calendar.name, feed, zone, DEFAULT_DAYS, new Date())
    this.#feeds.set(calendar.url, feed)
  }

  /** The occurrences from the start of yesterday until `days` days after the start of today. */
  #expand(name: string, feed: Feed, zone: string, days: number, now: Date): Occurrence[] {
    const today = dateIn(now, zone)
    const key = `${zone} ${today} ${days}`
    const cached = feed.expansions.get(key)
    if (cached) return cached

    const [year, month, day] = today.split('-').map(Number)
    const midnight = (offset: number) => new Date(wallToUtc(year, month, day + offset, 0, 0, 0, zone))
    const occurrences = expandIcs(
      feed.text,
      { from: midnight(-1), to: midnight(days) },
      zone,
      (uid, reason) => console.warn(`calendar "${name}": skipped ${redact(`${uid}: ${reason}`)}`),
    )
    // Another day's expansions are not asked for again.
    for (const old of feed.expansions.keys()) if (old.split(' ')[1] !== today) feed.expansions.delete(old)
    feed.expansions.set(key, occurrences)
    return occurrences
  }

  #file(url: string): string {
    return join(this.#dir, `${sha256(url).slice(0, 16)}.ics`)
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * Hash of an ICS text's content: unfolded, without `DTSTAMP` lines. Providers stamp `DTSTAMP` with the
 * request time, so the raw text changes on every poll even when no event did.
 */
function contentHash(text: string): string {
  const lines = text
    .replace(/\r?\n[ \t]/g, '')
    .split(/\r?\n/)
    .filter((line) => !/^DTSTAMP[;:]/i.test(line))
  return sha256(lines.join('\n'))
}

const message = (error: unknown) => redact(error instanceof Error ? error.message : String(error))

function logFailure(calendar: Calendar, error: unknown): void {
  console.error(`calendar "${calendar.name}" failed: ${message(error)}`)
}

/** `YYYY-MM-DD` of `at` in `zone`. */
function dateIn(at: Date, zone: string): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/** Epoch ms an event starts: an all-day one at local midnight. */
function startMs(event: AgendaEvent, zone: string): number {
  if (!event.allDay) return Date.parse(event.start)
  const [year, month, day] = event.start.split('-').map(Number)
  return wallToUtc(year, month, day, 0, 0, 0, zone)
}

function toEvent(o: Occurrence, calendar: Calendar, id: string, zone: string): AgendaEvent {
  const year = Number((o.allDay ? o.start : dateIn(new Date(o.start), zone)).slice(0, 4))
  const hasAge = calendar.birthdays && calendar.ages && o.firstYear >= FIRST_BIRTH_YEAR && o.firstYear < year
  return {
    id: `${id}:${o.uid}:${o.start}`,
    calendar: calendar.name,
    color: calendar.color,
    title: o.title,
    start: o.start,
    end: o.end,
    allDay: o.allDay,
    location: o.location,
    birthday: calendar.birthdays,
    turning: hasAge ? year - o.firstYear : null,
  }
}
