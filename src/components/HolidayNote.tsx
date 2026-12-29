import type { Holiday } from '@/data/holidays'

export default function HolidayNote({ holidays }: { holidays: Holiday[] | undefined }) {
  if (!holidays?.length) return null
  return (
    <span className="clock__note">
      {holidays.map((holiday) => (
        <span key={`${holiday.name}-${holiday.start.getTime()}`}>
          {' · '}
          {holiday.name}
        </span>
      ))}
    </span>
  )
}
