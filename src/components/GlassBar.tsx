import type { ReactNode } from 'react'
import AlertBanner from '@/components/AlertBanner'
import Clock from '@/components/Clock'
import WeatherIcon from '@/components/WeatherIcon'
import type { WeatherAlert } from '@/data/weather'
import type { BarContent, BarEvent } from '@/screens/glassPages'

interface Props {
  now: Date
  content: BarContent
  alerts?: WeatherAlert[]
  clockNote?: ReactNode
  /** Old or missing data, shown small under the bar. */
  staleNotes?: string[]
  /** The weather shown is old: it is dimmed, so nobody dresses by it. */
  weatherStale?: boolean
}

function EventRow({ event }: { event: BarEvent }) {
  return (
    <div className={`glass-bar__event glass-bar__event--${event.tone}`}>
      <span className="glass-bar__dot" style={{ backgroundColor: event.color }} />
      <div className="glass-bar__event-text">
        <span className="glass-bar__label">
          {event.label}
          {event.time && ` · ${event.time}`}
        </span>
        <span className="glass-bar__title-line">
          <span className="glass-bar__title">{event.title}</span>
          {event.more ? <span className="glass-bar__more">+{event.more}</span> : null}
        </span>
      </div>
    </div>
  )
}

/** The one thing on top of the photo: a frosted bar with the clock, the weather and what is coming up. */
export default function GlassBar({
  now,
  content,
  alerts,
  clockNote,
  staleNotes = [],
  weatherStale = false,
}: Props) {
  const { weather, events } = content
  return (
    <div className="glass-dock">
      <AlertBanner alerts={alerts} now={now} className="alert-banner--compact" />
      <div className="glass-bar">
        <Clock now={now} className="clock--bar" note={clockNote} />
        {weather && (
          <>
            <div className="glass-bar__rule" />
            <div className={`glass-bar__weather${weatherStale ? ' glass-bar__weather--stale' : ''}`}>
              <WeatherIcon sky={weather.sky} night={weather.night} />
              <div className="glass-bar__weather-text">
                <span className="glass-bar__temp">{weather.big}</span>
                {weather.note && <span className="glass-bar__note">{weather.note}</span>}
                {weather.later && <span className="glass-bar__later">{weather.later}</span>}
              </div>
            </div>
          </>
        )}
        {events.length > 0 && (
          <>
            <div className="glass-bar__rule" />
            <div className={`glass-bar__events${events.length > 1 ? ' glass-bar__events--stacked' : ''}`}>
              {events.map((event) => (
                <EventRow key={event.label} event={event} />
              ))}
            </div>
          </>
        )}
      </div>
      {staleNotes.length > 0 && <p className="glass-stale">{staleNotes.join(' · ')}</p>}
    </div>
  )
}
