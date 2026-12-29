import ICAL from 'ical.js'

type IcalTime = InstanceType<typeof ICAL.Time>
type IcalComponent = InstanceType<typeof ICAL.Component>
type IcalEvent = InstanceType<typeof ICAL.Event>

export interface Occurrence {
  uid: string
  title: string
  /** Timed: UTC ISO (`...Z`). All-day: `YYYY-MM-DD`. */
  start: string
  /** Same format as `start`; all-day ends are exclusive. Null when the event gives no end. */
  end: string | null
  allDay: boolean
  location: string | null
  /** Year of the series' first DTSTART (birthdays: the birth year). */
  firstYear: number
}

export interface Window {
  from: Date
  to: Date
}

/** Guard against rules that never pass the window (or never end). */
const MAX_STEPS = 50_000

/** Widest UTC offset either way: a floating time read as UTC is never further off than this. */
const SLACK_MS = 14 * 3_600_000

/** Told about a series that was left out (malformed) or cut short (too many occurrences). */
export type OnSkip = (uid: string, reason: string) => void

/**
 * Turns an ICS calendar into the occurrences that overlap `window`, sorted by start.
 * Times with a TZID the feed defines (VTIMEZONE) use that definition; an unknown TZID
 * that is an IANA name uses it via Intl; anything else (Windows names, floating times)
 * is read as wall-clock time in `fallbackZone`.
 * A malformed series is skipped and reported to `onSkip`; the rest of the calendar still shows.
 */
export function expandIcs(text: string, window: Window, fallbackZone: string, onSkip?: OnSkip): Occurrence[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('ics: not a calendar')
  const calendar = parseCalendar(text)

  const masters = new Map<string, IcalComponent>()
  const overrides = new Map<string, IcalComponent[]>()
  const orphans: IcalComponent[] = []
  for (const vevent of calendar.getAllSubcomponents('vevent')) {
    if (!vevent.hasProperty('dtstart')) continue
    const uid = String(vevent.getFirstPropertyValue('uid') ?? '')
    if (vevent.hasProperty('recurrence-id')) {
      overrides.set(uid, [...(overrides.get(uid) ?? []), vevent])
    } else if (masters.has(uid)) {
      orphans.push(vevent) // duplicate UID without RECURRENCE-ID: show it on its own
    } else {
      masters.set(uid, vevent)
    }
  }
  for (const [uid, list] of overrides) if (!masters.has(uid)) orphans.push(...list)

  const out: Sortable[] = []
  const ctx: Context = { window, fallbackZone, out, onSkip: onSkip ?? (() => {}) }
  for (const [uid, vevent] of masters) {
    try {
      expandSeries(new ICAL.Event(vevent, { exceptions: overrides.get(uid) ?? [] }), ctx)
    } catch (e) {
      ctx.onSkip(uid, reason(e))
    }
  }
  for (const vevent of orphans) {
    try {
      const event = new ICAL.Event(vevent, { exceptions: [] })
      push(event, event.startDate, event.endDate, event.startDate.year, ctx)
    } catch (e) {
      ctx.onSkip(String(vevent.getFirstPropertyValue('uid') ?? ''), reason(e))
    }
  }

  return out.sort((a, b) => a.key - b.key || Number(b.o.allDay) - Number(a.o.allDay)).map((s) => s.o)
}

interface Sortable {
  key: number
  o: Occurrence
}

interface Context {
  window: Window
  fallbackZone: string
  out: Sortable[]
  onSkip: OnSkip
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

function parseCalendar(text: string): IcalComponent {
  let jcal: unknown
  try {
    jcal = ICAL.parse(text)
  } catch (e) {
    throw new Error(`ics: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  const roots = (Array.isArray(jcal) && typeof jcal[0] === 'string' ? [jcal] : jcal) as unknown[]
  for (const root of roots) {
    const component = new ICAL.Component(root as string | unknown[])
    if (component.name === 'vcalendar') return component
  }
  throw new Error('ics: not a calendar')
}

function expandSeries(event: IcalEvent, ctx: Context): void {
  const firstYear = event.startDate.year
  if (!event.isRecurring()) {
    push(event, event.startDate, event.endDate, firstYear, ctx)
    return
  }

  const from = ctx.window.from.getTime()
  const to = ctx.window.to.getTime()
  // Rough instants (floating read as UTC) are within SLACK_MS of the real ones, so an occurrence that
  // ends before `from` even by the rough measure is skipped without the costly details and Intl work.
  const durationMs = event.duration.toSeconds() * 1000
  const seen = new Set<string>()
  const it = event.iterator()
  let finished = false
  for (let step = 0; step < MAX_STEPS; step++) {
    const rid = it.next()
    if (!rid) {
      finished = true
      break
    }
    const rough = rid.toUnixTime() * 1000
    if (rough - SLACK_MS >= to) {
      finished = true
      break
    }
    if (rough + durationMs + SLACK_MS < from) continue
    const details = event.getOccurrenceDetails(rid)
    seen.add(details.item.recurrenceId?.toString() ?? rid.toString())
    push(details.item, details.startDate, details.endDate, firstYear, ctx)
  }
  if (!finished) ctx.onSkip(String(event.uid ?? ''), `stopped after ${MAX_STEPS} occurrences`)

  // Overrides not reached above (skipped as past, or moved from past the window's end into it)
  // are checked on their own times.
  for (const [id, exception] of Object.entries(event.exceptions)) {
    if (!seen.has(id)) push(exception, exception.startDate, exception.endDate, firstYear, ctx)
  }
}

function push(item: IcalEvent, start: IcalTime, end: IcalTime, firstYear: number, ctx: Context): void {
  if (String(item.component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED') return

  const zone = zoneOf(item, ctx)
  const hasEnd = item.component.hasProperty('dtend') || item.component.hasProperty('duration')
  const allDay = start.isDate
  const startMs = instant(start, zone)
  // No DTEND/DURATION: an all-day event lasts its day (ical.js adds it), a timed one is a moment.
  const endMs = allDay || hasEnd ? instant(end, zone) : startMs
  const { from, to } = ctx.window
  const overlaps =
    startMs < to.getTime() && (endMs > from.getTime() || (endMs === startMs && startMs >= from.getTime()))
  if (!overlaps) return

  ctx.out.push({
    key: startMs,
    o: {
      uid: String(item.uid ?? ''),
      title: String(item.summary ?? ''),
      start: allDay ? isoDate(start) : new Date(startMs).toISOString(),
      end: allDay ? isoDate(end) : hasEnd ? new Date(endMs).toISOString() : null,
      allDay,
      location: item.location ? String(item.location) : null,
      firstYear,
    },
  })
}

/** The zone for times that ical.js left floating: the TZID if it is an IANA name, else the fallback. */
function zoneOf(item: IcalEvent, ctx: Context): string {
  const tzid = item.component.getFirstProperty('dtstart')?.getParameter('tzid')
  return typeof tzid === 'string' && isIanaZone(tzid) ? tzid : ctx.fallbackZone
}

/** Epoch ms of an ical.js time. Dates are their local midnight in `zone`. */
function instant(t: IcalTime, zone: string): number {
  if (t.isDate) return wallToUtc(t.year, t.month, t.day, 0, 0, 0, zone)
  const tzid = t.zone?.tzid
  if (tzid && tzid !== 'floating') return t.toUnixTime() * 1000 // UTC or a zone the feed defines
  return wallToUtc(t.year, t.month, t.day, t.hour, t.minute, t.second, zone)
}

function isoDate(t: IcalTime): string {
  // Date.UTC normalises an overflowing day (ical.js can leave day = 32 after `day += 1`).
  return new Date(Date.UTC(t.year, t.month - 1, t.day)).toISOString().slice(0, 10)
}

const formatters = new Map<string, Intl.DateTimeFormat | null>()

function formatter(zone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(zone)) {
    try {
      formatters.set(
        zone,
        new Intl.DateTimeFormat('en-US', {
          timeZone: zone,
          hourCycle: 'h23',
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
        }),
      )
    } catch {
      formatters.set(zone, null)
    }
  }
  return formatters.get(zone) ?? null
}

function isIanaZone(zone: string): boolean {
  return formatter(zone) !== null
}

/** Offset of `zone` from UTC at `ms`, in ms (CST = -6 h). */
function offsetAt(ms: number, zone: string): number {
  const fmt = formatter(zone)
  if (!fmt) return 0
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000
}

/** Epoch ms of a wall-clock time in `zone`. An ambiguous fall-back time takes one of its two instants. */
export function wallToUtc(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  zone: string,
): number {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s)
  const first = asUtc - offsetAt(asUtc, zone)
  const second = asUtc - offsetAt(first, zone)
  if (second + offsetAt(second, zone) === asUtc) return second
  return Math.max(first, second) // inside a spring-forward gap: the later side (02:30 → 03:30 CDT)
}
