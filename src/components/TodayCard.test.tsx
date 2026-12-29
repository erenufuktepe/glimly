import { act, render, screen } from '@testing-library/react'
import type { CalendarEvent } from '@/data/calendar'
import TodayCard from './TodayCard'
import { SIZES } from './todayPlan'

const now = new Date(2026, 10, 30, 7, 0)

const event = (id: string, start: Date, location: string | null = null): CalendarEvent => ({
  id,
  calendar: 'Home',
  color: '#3d5a80',
  title: id,
  start,
  end: null,
  allDay: false,
  location,
})

const today = Array.from({ length: 3 }, (_, i) =>
  event(`Busy ${i + 1}`, new Date(2026, 10, 30, 9 + i), `Room ${i + 1}`),
)
const week = [event('Vet', new Date(2026, 11, 1, 10)), event('Lunch', new Date(2026, 11, 3, 12))]
const birthdays = [
  { label: "Alex's birthday", date: new Date(2026, 10, 30), turning: null },
  { label: "Sam's birthday", date: new Date(2026, 11, 4), turning: null },
]
const holidays = [{ name: 'Example Day', start: new Date(2026, 11, 2), days: 1, countries: ['US'] }]

let resize: () => void = () => {}
let cardHeight = 0

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('today-card') ? cardHeight * 16 : 0
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const titles = (container: HTMLElement, selector: string) =>
  [...container.querySelectorAll(selector)].map((el) => el.textContent)

function renderCard(height: number) {
  cardHeight = height
  return render(<TodayCard today={today} week={week} birthdays={birthdays} holidays={holidays} now={now} />)
}

describe('TodayCard', () => {
  it('shows everything that fits, without locations once a birthday shows', () => {
    const { container } = renderCard(1000)
    expect(titles(container, '.events__title')).toEqual(['Busy 1', 'Busy 2', 'Busy 3'])
    expect(container.querySelector('.events__where')).toBeNull()
    expect(titles(container, '.week__text > span:first-child')).toEqual([
      "Alex's birthday",
      'Vet',
      'Example Day',
      "Sam's birthday",
    ])
  })

  it('keeps two birthday or holiday rows and one of today on a short card, counting the rest beside the label', () => {
    const s = SIZES
    const { container } = renderCard(s.todayRow + 2 * s.cardGap + s.rule + 2 * s.weekRow + s.weekGap)
    expect(titles(container, '.events__title')).toEqual(['Busy 1'])
    expect(screen.getByText('+2 more')).toBeInTheDocument()
    expect(titles(container, '.week__text > span:first-child')).toEqual(["Alex's birthday", 'Example Day'])
  })

  it("keeps one of today and today's birthday when even that does not fit, and follows a resize", () => {
    const { container } = renderCard(0)
    expect(titles(container, '.events__title')).toEqual(['Busy 1'])
    expect(titles(container, '.week__text > span:first-child')).toEqual(["Alex's birthday"])

    cardHeight = 1000
    act(() => resize())
    expect(titles(container, '.events__title')).toHaveLength(3)
  })
})
