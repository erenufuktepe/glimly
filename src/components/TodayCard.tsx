import type { CalendarEvent, UpcomingBirthday } from '@/data/calendar'
import type { Holiday } from '@/data/holidays'
import { useRemHeight } from '@/lib/useRemHeight'
import { TodayEvents, WeekEvents } from './EventList'
import { planToday, weekRows } from './todayPlan'

interface Props {
  today: CalendarEvent[]
  week: CalendarEvent[]
  birthdays: UpcomingBirthday[]
  holidays: Holiday[]
  now: Date
}

/** The Today card under its label: today's events over the rest of the week, as many whole rows as fit. */
export default function TodayCard({ today, week, birthdays, holidays, now }: Props) {
  const [ref, height] = useRemHeight<HTMLDivElement>()
  const { priority, ordinary } = weekRows(week, birthdays, holidays)
  const plan = planToday(height, today, priority.length, ordinary.length)
  const weekShown = [...priority.slice(0, plan.priority), ...ordinary.slice(0, plan.ordinary)].sort(
    (a, b) => a.date.getTime() - b.date.getTime(),
  )

  const hidden = today.length - plan.today

  return (
    <>
      <h2 className="label today-label">
        Today
        {hidden > 0 && <span className="today-label__more">+{hidden} more</span>}
      </h2>
      <div className="today-card" ref={ref}>
        <TodayEvents
          events={today.slice(0, plan.today)}
          locations={plan.locations}
          emptyText={today.length === 0 ? 'Nothing else today' : undefined}
        />
        {weekShown.length > 0 && (
          <>
            <div className="rule" />
            <WeekEvents rows={weekShown} now={now} />
          </>
        )}
      </div>
    </>
  )
}
