import { planToday, SIZES } from './todayPlan'

const plain = { location: null }
const located = { location: 'Room 1' }
const events = (n: number, event: { location: string | null } = plain) =>
  Array.from({ length: n }, () => event)

/** Height of t plain today rows, a rule and n week rows. */
function height(t: number, week: number) {
  const s = SIZES
  const today = t * s.todayRow + (t - 1) * s.todayGap
  return today + (week ? 2 * s.cardGap + s.rule + week * s.weekRow + (week - 1) * s.weekGap : 0)
}

describe('planToday', () => {
  it('shows three of today, with locations, and four of the week when there is room', () => {
    expect(planToday(Infinity, events(5, located), 0, 6)).toEqual({
      today: 3,
      locations: true,
      priority: 0,
      ordinary: 4,
    })
  })

  it('hides locations whenever a birthday or holiday shows', () => {
    expect(planToday(Infinity, events(2, located), 1, 0).locations).toBe(false)
  })

  it('hides locations before a today row when nothing else needs the room', () => {
    expect(planToday(height(3, 0), events(3, located), 0, 0)).toMatchObject({
      today: 3,
      locations: false,
    })
  })

  it("gives way with today's rows first, down to one, then a second birthday", () => {
    expect(planToday(height(2, 2), events(8), 3, 4)).toEqual({
      today: 2,
      locations: false,
      priority: 2,
      ordinary: 0,
    })
    expect(planToday(height(1, 2), events(8), 2, 0)).toMatchObject({ today: 1, priority: 2 })
    expect(planToday(height(1, 1), events(8), 2, 0)).toMatchObject({ today: 1, priority: 1 })
    // No room at all: still one of each.
    expect(planToday(0, events(8), 2, 3)).toEqual({ today: 1, locations: false, priority: 1, ordinary: 0 })
  })

  it('fills the rest of the week with more birthdays and holidays, then ordinary events', () => {
    expect(planToday(height(1, 3), events(1), 1, 5)).toMatchObject({ priority: 1, ordinary: 2 })
    expect(planToday(height(1, 3), events(1), 3, 5)).toMatchObject({ priority: 3, ordinary: 0 })
    expect(planToday(Infinity, events(1), 3, 5)).toMatchObject({ priority: 3, ordinary: 1 })
  })

  it('makes room for the "nothing today" line', () => {
    expect(planToday(SIZES.empty + 2 * SIZES.cardGap + SIZES.rule + SIZES.weekRow, [], 0, 3).ordinary).toBe(1)
  })
})
