import Clock from '@/components/Clock'
import MoonIcon from '@/components/MoonIcon'
import WeatherIcon from '@/components/WeatherIcon'
import { useAgenda, useForecast, useSchedule, useStaleness, useUnits } from '@/data/queries'
import { eventTime } from '@/data/calendar'
import { formatTemp, skyOf } from '@/data/weather'
import { addDays, degrees, shortTimeLabel, timeLabel } from '@/lib/format'
import { moonPhase } from '@/lib/moon'

// The hour people head out: what to dress for.
const MORNING_HOUR = 7

export default function WindDownScreen({ now }: { now: Date }) {
  const agenda = useAgenda()
  const forecast = useForecast()
  const schedule = useSchedule()
  const units = useUnits()
  const stale = useStaleness(now)

  // An "off" after midnight belongs to tomorrow.
  const offToday = schedule.startOf('off', now)
  const offAt = offToday && offToday > now ? offToday : schedule.startOf('off', addDays(now, 1))

  const first = agenda.data?.on(addDays(now, 1)).find((event) => !event.allDay)
  const tomorrow = forecast.data?.upcomingDays(now, 1)[0]
  const tomorrowMorning = addDays(now, 1)
  tomorrowMorning.setHours(MORNING_HOUR)
  const morning = forecast.data?.hourAt(tomorrowMorning)
  const moon = moonPhase(now)

  return (
    <main className="screen wind-down">
      <Clock now={now} className="clock--wind-down" />
      {(first || tomorrow) && (
        <div className="wind-down__line">
          {first && (
            <div>
              <span className="label wind-down__label">Tomorrow first</span>
              {eventTime(first)} · {first.title}
            </div>
          )}
          {tomorrow && (
            <div className="wind-down__weather">
              <WeatherIcon sky={skyOf(tomorrow.code).sky} />
              {skyOf(tomorrow.code).label} · {degrees(formatTemp(tomorrow.high, units))} /{' '}
              {degrees(formatTemp(tomorrow.low, units))}
            </div>
          )}
        </div>
      )}
      <div className="wind-down__extras">
        {morning && (
          <span>
            {shortTimeLabel(morning.time)} tomorrow · {degrees(formatTemp(morning.temp, units))}
          </span>
        )}
        {tomorrow && <span>Sunrise {timeLabel(tomorrow.sunrise)}</span>}
        <span className="wind-down__moon">
          <MoonIcon phase={moon} />
          {moon.name}
        </span>
      </div>
      {offAt && <p className="wind-down__off">Screen turns off at {timeLabel(offAt)}</p>}
      {stale.notes.length > 0 && <p className="wind-down__stale">{stale.notes.join(' · ')}</p>}
    </main>
  )
}
