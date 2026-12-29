import type { DisplaySettings } from '@shared/api'
import type { Mode } from '@/lib/schedule'
import { browserFetch, HttpError, isRecord, type Fetcher } from './http'

/** The server answers 503 until it has loaded a valid config at least once. */
export class NoConfigError extends HttpError {
  constructor(
    url: string,
    readonly configError: string,
  ) {
    super(url, 503)
  }
}

function parseSettings(body: unknown): DisplaySettings {
  if (
    !isRecord(body) ||
    !isRecord(body.schedule) ||
    !isRecord(body.schedule.weekday) ||
    !isRecord(body.schedule.weekend)
  )
    throw new Error('settings: bad response')
  return body as unknown as DisplaySettings
}

export class SettingsClient {
  constructor(private readonly fetcher: Fetcher = browserFetch) {}

  async settings(): Promise<DisplaySettings> {
    const url = '/api/settings'
    const response = await this.fetcher(url, { cache: 'no-store' })
    if (response.status === 503) {
      const body: unknown = await response.json().catch(() => null)
      if (isRecord(body) && typeof body.configError === 'string')
        throw new NoConfigError(url, body.configError)
    }
    if (!response.ok) throw new HttpError(url, response.status)
    return parseSettings(await response.json())
  }

  /** Tells the server which screen is up. */
  async rendered(mode: Mode): Promise<void> {
    const url = '/api/rendered'
    const response = await this.fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    })
    if (!response.ok) throw new HttpError(url, response.status)
  }
}
