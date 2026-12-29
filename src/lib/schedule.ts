import type { ScheduleSettings, SlotTimes } from '@shared/api'

export type Mode = 'morning' | 'day' | 'evening' | 'windDown' | 'off'

interface Slot {
  mode: Mode
  startsAt: number
}

const minutes = (hour: number, minute = 0) => hour * 60 + minute

export const DEFAULT_SLOTS: Slot[] = [
  { mode: 'morning', startsAt: minutes(6, 30) },
  { mode: 'day', startsAt: minutes(9) },
  { mode: 'evening', startsAt: minutes(17) },
  { mode: 'windDown', startsAt: minutes(21) },
  { mode: 'off', startsAt: minutes(23) },
]

function toSlots(times: SlotTimes): Slot[] {
  return Object.entries(times).map(([mode, time]) => {
    const [hour, minute] = time.split(':').map(Number)
    return { mode: mode as Mode, startsAt: minutes(hour, minute) }
  })
}

const isWeekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6

const byStart = (slots: Slot[]) => {
  if (slots.length === 0) throw new Error('schedule: no slots')
  return [...slots].sort((a, b) => a.startsAt - b.startsAt)
}

export class ModeSchedule {
  private readonly weekday: Slot[]
  private readonly weekend: Slot[]

  constructor(weekday: Slot[] = DEFAULT_SLOTS, weekend: Slot[] = weekday) {
    this.weekday = byStart(weekday)
    this.weekend = byStart(weekend)
  }

  static fromSettings({ weekday, weekend }: ScheduleSettings): ModeSchedule {
    return new ModeSchedule(toSlots(weekday), toSlots(weekend))
  }

  modeAt(date: Date): Mode {
    const now = minutes(date.getHours(), date.getMinutes())
    const current = [...this.slotsOn(date)].reverse().find((slot) => slot.startsAt <= now)
    if (current) return current.mode
    // Before the first slot of the day we are still in the last slot of yesterday.
    const yesterday = this.slotsOn(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1))
    return yesterday[yesterday.length - 1].mode
  }

  /** When `mode` starts on `date`'s day, or null if that day has no such slot. */
  startOf(mode: Mode, date: Date = new Date()): Date | null {
    const slot = this.slotsOn(date).find((candidate) => candidate.mode === mode)
    if (!slot) return null
    const start = new Date(date)
    start.setHours(Math.floor(slot.startsAt / 60), slot.startsAt % 60, 0, 0)
    return start
  }

  private slotsOn(date: Date): Slot[] {
    return isWeekend(date) ? this.weekend : this.weekday
  }
}
