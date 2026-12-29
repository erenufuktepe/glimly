import { agoLabel } from './format'

/**
 * Data this old means a real outage, not a blip: only then do the screens say so. Calendars are read every
 * 5 min and forecasts every 15, so a short Wi-Fi drop never shows.
 */
export const STALE_AFTER_MS = 3 * 60 * 60_000

/** A source with no data at all is an outage once the page has waited this long for it. */
const PAGE_STARTED = Date.now()

export interface SourceState {
  /** When the data shown was fetched, in ms; 0 when there is none. */
  updatedAt: number
  /** The last try failed. */
  failed: boolean
}

export const isStale = (source: SourceState, now: Date) =>
  source.updatedAt > 0 && now.getTime() - source.updatedAt >= STALE_AFTER_MS

/**
 * One short line per source in an outage, e.g. "Weather updated 4 h ago"; none otherwise. `startedAt` is when
 * the page started waiting, for a source that has never loaded.
 */
export function staleNotes(
  now: Date,
  sources: Record<string, SourceState | null>,
  startedAt = PAGE_STARTED,
): string[] {
  return Object.entries(sources).flatMap(([label, source]) => {
    if (!source) return []
    if (source.updatedAt === 0) {
      const waited = now.getTime() - startedAt >= STALE_AFTER_MS
      return source.failed && waited ? [`${label} unavailable`] : []
    }
    return isStale(source, now) ? [`${label} updated ${agoLabel(source.updatedAt, now.getTime())}`] : []
  })
}
