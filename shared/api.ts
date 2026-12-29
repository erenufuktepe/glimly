/** What the server's `/api` routes answer, shared with the web app. */

export type SlotTimes = Partial<Record<'morning' | 'day' | 'evening' | 'windDown' | 'off', string>>

export type ScheduleSettings = { weekday: SlotTimes; weekend: SlotTimes }

export interface DisplaySettings {
  location: { latitude: number; longitude: number; timezone: string; country: string }
  units: 'fahrenheit' | 'celsius'
  holidays: { countries: string[]; region: string | null }
  schedule: ScheduleSettings
  calendars: { name: string; color: string }[]
  headlines: boolean
  configError: string | null
  /** A release the updater rolled back in the last 24 h, for the Morning screen. */
  updateNote: string | null
}

/** The kiosk's last render ping, which the updater waits for after a release. */
export interface RenderedInfo {
  /** UTC ISO (`...Z`). */
  at: string | null
  mode: string | null
}

export interface AgendaEvent {
  id: string
  calendar: string
  color: string
  title: string
  /** Timed: UTC ISO (`...Z`). All-day: `YYYY-MM-DD`. */
  start: string
  /** Same format as `start`; all-day ends are exclusive. Null when the event gives no end. */
  end: string | null
  allDay: boolean
  location: string | null
  birthday: boolean
  /** Age reached on this birthday, or null when not shown or unknown. */
  turning: number | null
}

export interface AgendaResponse {
  events: AgendaEvent[]
  /**
   * UTC ISO: the last good read of the calendar read least recently, so an old time means at least one
   * calendar is failing. Null before any calendar has been read.
   */
  checkedAt?: string | null
}

export interface HeadlineItem {
  title: string
  /** Plain text, at most 200 characters and an `…`. */
  summary: string
  /** The feed's own title. */
  source: string
  /** UTC ISO (`...Z`). */
  published: string
  link: string | null
  image: string | null
}

export interface HeadlinesResponse {
  items: HeadlineItem[]
}

export interface VersionInfo {
  version: string
  /** Random per server start: a new one tells the kiosk the container restarted, so it reloads. */
  bootId: string
}
