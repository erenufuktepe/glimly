import AlertBanner from '@/components/AlertBanner'
import Clock from '@/components/Clock'
import HolidayNote from '@/components/HolidayNote'
import Slideshow from '@/components/Slideshow'
import StaleNote from '@/components/StaleNote'
import TodayCard from '@/components/TodayCard'
import { HighLow } from '@/components/Temperature'
import WeatherAdvice from '@/components/WeatherAdvice'
import WeatherIcon from '@/components/WeatherIcon'
import {
  agendaUpdatedAt,
  useAgenda,
  useForecast,
  useHeadlines,
  useHolidays,
  usePhotos,
  useSettings,
  useUnits,
  useWeatherAlerts,
} from '@/data/queries'
import { formatTemp, skyOf } from '@/data/weather'
import { timeLabel, weekday, degrees } from '@/lib/format'
import { isDark, sunPhase } from '@/lib/sun'

// Today and the next few days: a week of numbers is more than a glance takes in.
const DAYS_AHEAD = 4

export default function MorningScreen({ now }: { now: Date }) {
  const agenda = useAgenda()
  const forecast = useForecast()
  const alerts = useWeatherAlerts()
  const headlines = useHeadlines()
  const showHeadlines = useSettings().data?.headlines === true
  const units = useUnits()
  const photos = usePhotos()
  const holidays = useHolidays()

  const report = forecast.data
  const today = report?.today(now)
  const current = report ? skyOf(report.forecast.now.code) : null
  const advice = report?.advice(now, units) ?? []

  const temperature = (fahrenheit: number) => degrees(formatTemp(fahrenheit, units))

  return (
    <main className="screen morning">
      <Slideshow photos={photos.data ?? []} blurred sun={sunPhase(now, today)} />
      <div className="morning__grid">
        <div className="morning__col">
          <section className="glass morning__clock">
            <Clock now={now} note={<HolidayNote holidays={holidays.data?.on(now)} />} />
          </section>

          <section className="glass morning__today" aria-label="Calendar">
            {agenda.data ? (
              <TodayCard
                today={agenda.data.remainingToday(now)}
                week={agenda.data.laterThisWeek(now)}
                birthdays={agenda.data.upcomingBirthdays(now)}
                holidays={holidays.data?.startingAfter(now) ?? []}
                now={now}
              />
            ) : (
              <>
                <h2 className="label">Today</h2>
                <p className="muted">{agenda.isError ? 'Calendar unavailable' : 'Loading calendar…'}</p>
              </>
            )}
            <StaleNote label="Calendar" updatedAt={agendaUpdatedAt(agenda)} now={now} />
          </section>
        </div>
        <div className="morning__col">
          <section className="glass morning__weather" aria-label="Weather">
            <AlertBanner alerts={alerts.data} now={now} />
            {report && current ? (
              <>
                <div className="morning__now">
                  <WeatherIcon sky={current.sky} night={isDark(now, today)} className="morning__now-icon" />
                  <div className="morning__temp">{temperature(report.forecast.now.temp)}</div>
                  <div className="morning__now-detail">
                    <strong>{current.label}</strong>
                    <span>
                      Feels {temperature(report.forecast.now.feelsLike)}
                      {today && (
                        <>
                          {' '}
                          · H {temperature(today.high)} L {temperature(today.low)}
                        </>
                      )}
                    </span>
                  </div>
                  {today && (
                    <div className="morning__sun">
                      <span>Sunrise {timeLabel(today.sunrise)}</span>
                      <span>Sunset {timeLabel(today.sunset)}</span>
                    </div>
                  )}
                </div>
                <WeatherAdvice advice={advice} />
                <ol className="morning__days">
                  {report.upcomingDays(now, DAYS_AHEAD).map((day) => (
                    <li key={day.date.toISOString()} className="morning__day">
                      <span className="morning__day-name">{weekday(day.date)}</span>
                      <WeatherIcon sky={skyOf(day.code).sky} />
                      <HighLow high={day.high} low={day.low} units={units} />
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <p className="muted">{forecast.isError ? 'Weather unavailable' : 'Loading weather…'}</p>
            )}
            <StaleNote label="Weather" updatedAt={forecast.dataUpdatedAt} now={now} />
          </section>

          {showHeadlines && (
            <section className="glass morning__news" aria-label="Headlines">
              <h2 className="label">Headlines</h2>
              {headlines.data?.length ? (
                <ul className="headlines">
                  {headlines.data.map((item, index) => (
                    <li key={`${item.published.getTime()}-${index}`} className="headlines__item">
                      <span className="headlines__source">{item.source}</span>
                      <span className="headlines__title">{item.title}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  {headlines.data
                    ? 'No headlines right now'
                    : headlines.isError
                      ? 'Headlines unavailable'
                      : 'Loading headlines…'}
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </main>
  )
}
