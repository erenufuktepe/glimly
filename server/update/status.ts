import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** What the host's updater last wrote to `cache/update/status.json`. */
export interface UpdateStatus {
  /** The release that failed and was rolled back. */
  rolledBack: string | null
  /** When, as an ISO time. */
  at: string | null
}

const NOTE_FOR_MS = 24 * 3_600_000

const EMPTY: UpdateStatus = { rolledBack: null, at: null }

/** An absent or unreadable file means there is nothing to tell. */
export function readUpdateStatus(cacheDir: string): UpdateStatus {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(join(cacheDir, 'update', 'status.json'), 'utf8'))
  } catch {
    return EMPTY
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY
  const { rolledBack = null, at = null } = raw as Record<string, unknown>
  if (rolledBack !== null && typeof rolledBack !== 'string') return EMPTY
  if (at !== null && (typeof at !== 'string' || Number.isNaN(Date.parse(at)))) return EMPTY
  return { rolledBack, at }
}

/** The corner note for a rollback in the last 24 h, else null. */
export function updateNote({ rolledBack, at }: UpdateStatus, now: Date): string | null {
  if (!rolledBack || !at) return null
  // Either side of now: the Pi has no clock battery, so `at` may have been written a little ahead.
  const age = Math.abs(now.getTime() - Date.parse(at))
  return age < NOTE_FOR_MS ? `Update ${rolledBack} failed and was rolled back` : null
}
