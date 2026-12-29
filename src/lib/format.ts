export interface ClockParts {
  time: string
  meridiem: string
}

export function clockParts(date: Date): ClockParts {
  const hours = date.getHours()
  const hour12 = hours % 12 === 0 ? 12 : hours % 12
  return {
    time: `${hour12}:${String(date.getMinutes()).padStart(2, '0')}`,
    meridiem: hours < 12 ? 'AM' : 'PM',
  }
}

export function timeLabel(date: Date): string {
  const { time, meridiem } = clockParts(date)
  return `${time} ${meridiem}`
}

export function shortTimeLabel(date: Date): string {
  const { time, meridiem } = clockParts(date)
  return `${time.replace(/:00$/, '')} ${meridiem}`
}

export function longDate(date: Date): string {
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

export function weekday(date: Date, style: 'short' | 'long' = 'short'): string {
  return date.toLocaleDateString('en-US', { weekday: style })
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

export function sameDay(a: Date, b: Date): boolean {
  return startOfDay(a).getTime() === startOfDay(b).getTime()
}

export function daysBetween(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000)
}

export function relativeDay(target: Date, now: Date): string {
  const days = daysBetween(now, target)
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  return weekday(target, 'long')
}

export const degrees = (value: number) => `${Math.round(value)}°`

export function agoLabel(then: number, now: number): string {
  const mins = Math.max(0, Math.round((now - then) / 60_000))
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  return `${hours} h ago`
}
