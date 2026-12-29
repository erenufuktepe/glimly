import { useEffect, useState } from 'react'

// Re-renders on each minute boundary, so the clock flips exactly when the minute changes.
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      const current = new Date()
      const untilNextMinute = 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds())
      timer = setTimeout(() => {
        setNow(new Date())
        schedule()
      }, untilNextMinute + 50)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [])

  return now
}
