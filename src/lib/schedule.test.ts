import { ModeSchedule } from './schedule'

const at = (hours: number, minutes = 0) => new Date(2026, 10, 30, hours, minutes)

describe('ModeSchedule', () => {
  const schedule = new ModeSchedule()

  it.each([
    [at(6, 29), 'off'],
    [at(6, 30), 'morning'],
    [at(8, 59), 'morning'],
    [at(9), 'day'],
    [at(16, 59), 'day'],
    [at(17), 'evening'],
    [at(21), 'windDown'],
    [at(22, 59), 'windDown'],
    [at(23), 'off'],
    [at(0, 5), 'off'],
  ])('%s is %s', (date, mode) => {
    expect(schedule.modeAt(date)).toBe(mode)
  })

  it('wraps to the last slot before the first one of the day', () => {
    const custom = new ModeSchedule([
      { mode: 'day', startsAt: 600 },
      { mode: 'evening', startsAt: 1200 },
    ])
    expect(custom.modeAt(at(3))).toBe('evening')
  })

  it('reports when a mode starts', () => {
    const off = schedule.startOf('off')!
    expect([off.getHours(), off.getMinutes()]).toEqual([23, 0])
  })

  it('refuses an empty schedule', () => {
    expect(() => new ModeSchedule([])).toThrow()
  })
})

describe('ModeSchedule.fromSettings', () => {
  const weekday = { morning: '06:30', day: '09:00', evening: '17:00', windDown: '21:00', off: '23:00' }
  const schedule = ModeSchedule.fromSettings({ weekday, weekend: { ...weekday, morning: '08:00' } })
  // 2026-11-28 is a Saturday.
  const saturday = (hours: number, minutes = 0) => new Date(2026, 10, 28, hours, minutes)
  const sunday = (hours: number, minutes = 0) => new Date(2026, 10, 29, hours, minutes)
  const monday = (hours: number, minutes = 0) => new Date(2026, 10, 30, hours, minutes)

  it.each([
    [saturday(7), 'off'],
    [saturday(8), 'morning'],
    [sunday(7), 'off'],
    [monday(7), 'morning'],
  ])('%s is %s', (date, mode) => {
    expect(schedule.modeAt(date)).toBe(mode)
  })

  it('goes from evening to off without a wind-down', () => {
    const slots = { morning: '06:30', evening: '17:00', off: '23:00' }
    const short = ModeSchedule.fromSettings({ weekday: slots, weekend: slots })
    expect(short.modeAt(monday(22, 59))).toBe('evening')
    expect(short.modeAt(monday(23))).toBe('off')
    expect(short.startOf('windDown', monday(12))).toBeNull()
  })

  it("stays in yesterday's last slot until today's first, across the weekend's edges", () => {
    const late = ModeSchedule.fromSettings({
      weekday: { day: '09:00', off: '23:00' },
      weekend: { day: '09:00', evening: '18:00' },
    })
    expect(late.modeAt(saturday(1))).toBe('off')
    expect(late.modeAt(monday(1))).toBe('evening')
  })

  it("reports when a mode starts on the given date's kind of day", () => {
    expect(schedule.startOf('morning', saturday(1))).toEqual(saturday(8))
    expect(schedule.startOf('morning', monday(1))).toEqual(monday(6, 30))
  })
})
