import type { CalendarEvent } from '@/data/calendar'
import { eventTime } from '@/data/calendar'
import { relativeDay, weekday } from '@/lib/format'
import type { WeekRow } from './todayPlan'

interface TodayProps {
  events: CalendarEvent[]
  locations?: boolean
  emptyText?: string
}

export function TodayEvents({ events, locations = true, emptyText = 'Nothing on the calendar' }: TodayProps) {
  if (events.length === 0) return <p className="events__empty">{emptyText}</p>
  return (
    <ul className="events">
      {events.map((event) => {
        const where = locations ? event.location : null
        return (
          <li
            key={`${event.id}-${event.start.getTime()}`}
            className={`events__item${where ? ' events__item--located' : ''}`}
          >
            <span className="events__dot" style={{ backgroundColor: event.color }} aria-hidden="true" />
            <span className="events__time">{eventTime(event)}</span>
            <span className="events__body">
              <span className="events__title">{event.title}</span>
              {where && <span className="events__where">{where}</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export function WeekEvents({ rows, now }: { rows: WeekRow[]; now: Date }) {
  return (
    <ul className="week">
      {rows.map((row) => (
        <li key={row.key} className={`week__item week__item--${row.kind}`}>
          <span className="events__dot" style={{ backgroundColor: row.color }} aria-hidden="true" />
          <span className="week__day">
            {relativeDay(row.date, now) === 'Today' ? 'Today' : weekday(row.date)}
          </span>
          <span className="week__text">
            <span>{row.text}</span>
            {row.detail && <span className="week__detail"> · {row.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}
