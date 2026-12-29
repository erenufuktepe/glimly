import type { WeatherAlert } from '@/data/weather'
import { relativeDay, timeLabel } from '@/lib/format'

interface Props {
  alerts: WeatherAlert[] | undefined
  now: Date
  className?: string
}

export default function AlertBanner({ alerts, now, className }: Props) {
  if (!alerts || alerts.length === 0) return null
  const events = [...new Set(alerts.map((alert) => alert.event))]
  const ends = alerts.map((alert) => alert.ends).find((date): date is Date => date !== null)
  return (
    <div className={`alert-banner ${className ?? ''}`} role="status">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M12 3l10 18H2z" strokeLinejoin="round" />
        <path d="M12 10v5M12 18v.01" strokeLinecap="round" />
      </svg>
      <span>
        {events.join(' · ')}
        {ends && (
          <span className="alert-banner__until">
            {' '}
            until {relativeDay(ends, now) === 'Today' ? '' : `${relativeDay(ends, now)} `}
            {timeLabel(ends)}
          </span>
        )}
      </span>
    </div>
  )
}
