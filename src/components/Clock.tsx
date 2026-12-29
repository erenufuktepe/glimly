import type { ReactNode } from 'react'
import { clockParts, longDate } from '@/lib/format'

interface Props {
  now: Date
  className?: string
  showDate?: boolean
  note?: ReactNode
}

export default function Clock({ now, className, showDate = true, note }: Props) {
  const { time, meridiem } = clockParts(now)
  return (
    <div className={`clock ${className ?? ''}`}>
      <div className="clock__time">
        <time dateTime={now.toISOString()}>{time}</time>
        <span className="clock__meridiem">{meridiem}</span>
      </div>
      {showDate && (
        <div className="clock__date">
          {longDate(now)}
          {note}
        </div>
      )}
    </div>
  )
}
