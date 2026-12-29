import type { CalendarEvent, UpcomingBirthday } from '@/data/calendar'
import { holidayLabel, type Holiday } from '@/data/holidays'
import { shortTimeLabel } from '@/lib/format'

export interface WeekRow {
  key: string
  date: Date
  text: string
  detail: string | null
  kind: 'event' | 'birthday' | 'holiday'
  color: string | undefined
}

const byDate = (a: WeekRow, b: WeekRow) => a.date.getTime() - b.date.getTime()

/** The rest of the week as rows: birthdays and holidays (`priority`) apart from events (`ordinary`), each by date. */
export function weekRows(
  events: CalendarEvent[],
  birthdays: UpcomingBirthday[],
  holidays: Holiday[],
): { priority: WeekRow[]; ordinary: WeekRow[] } {
  const priority = [
    ...birthdays.map((birthday): WeekRow => ({
      key: `bday-${birthday.label}-${birthday.date.getTime()}`,
      date: birthday.date,
      text: `${birthday.label}${birthday.turning ? ` (${birthday.turning})` : ''}`,
      detail: null,
      kind: 'birthday',
      color: undefined,
    })),
    ...holidays.map((holiday): WeekRow => ({
      key: `holiday-${holiday.name}-${holiday.start.getTime()}`,
      date: holiday.start,
      text: holidayLabel(holiday),
      detail: holiday.countries.join(' · '),
      kind: 'holiday',
      color: undefined,
    })),
  ].sort(byDate)
  const ordinary = events.map((event): WeekRow => ({
    key: `${event.id}-${event.start.getTime()}`,
    date: event.start,
    text: event.title,
    detail: event.allDay ? null : shortTimeLabel(event.start),
    kind: 'event',
    color: event.color,
  }))
  return { priority, ordinary: ordinary.sort(byDate) }
}

/** Heights in rem, as frame.css fixes them for the Today card. */
export const SIZES = {
  todayRow: 4.5,
  locatedRow: 7,
  todayGap: 1.75,
  empty: 3,
  cardGap: 1.75,
  rule: 0.125,
  weekRow: 3,
  weekGap: 1.5,
}

const MAX_TODAY = 3
const MAX_PRIORITY = 2
const MAX_WEEK = 4

export interface TodayPlan {
  /** Today's events to show; the rest are counted as "+N more" beside the card's label. */
  today: number
  locations: boolean
  /** Birthdays and holidays to show, the earliest first. */
  priority: number
  ordinary: number
}

/**
 * What fits the Today card's `height` (rem; Infinity before it is measured). Birthdays and holidays come first, up
 * to two, and then no today row shows its location; at least one of today's events always shows, before a second
 * birthday or holiday. More birthdays and holidays, then ordinary events of the week, take what is left.
 */
export function planToday(
  height: number,
  today: Pick<CalendarEvent, 'location'>[],
  priority: number,
  ordinary: number,
): TodayPlan {
  const s = SIZES
  const total = ({ today: t, locations, priority: p, ordinary: o }: TodayPlan) => {
    const rows = today.slice(0, t)
    const todayHeight =
      today.length === 0
        ? s.empty
        : rows.reduce((sum, e) => sum + (locations && e.location ? s.locatedRow : s.todayRow), 0) +
          (t - 1) * s.todayGap
    const week = p + o
    return todayHeight + (week ? 2 * s.cardGap + s.rule + week * s.weekRow + (week - 1) * s.weekGap : 0)
  }
  const fits = (plan: TodayPlan) => total(plan) <= height + 0.01

  const plan: TodayPlan = {
    today: Math.min(today.length, MAX_TODAY),
    locations: priority === 0,
    priority: Math.min(priority, MAX_PRIORITY),
    ordinary: 0,
  }
  if (!fits(plan)) plan.locations = false
  while (!fits(plan) && plan.today > 1) plan.today--
  if (!fits(plan) && plan.priority > 1) plan.priority = 1
  // What is left goes to more birthdays and holidays, then to ordinary events.
  while (plan.priority + plan.ordinary < MAX_WEEK) {
    const more =
      plan.priority < priority
        ? { ...plan, priority: plan.priority + 1 }
        : plan.ordinary < ordinary
          ? { ...plan, ordinary: plan.ordinary + 1 }
          : null
    if (!more || !fits(more)) break
    Object.assign(plan, more)
  }
  return plan
}
