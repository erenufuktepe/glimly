import { render } from '@testing-library/react'
import type { CalendarEvent } from '@/data/calendar'
import { TodayEvents, WeekEvents } from './EventList'
import { weekRows } from './todayPlan'

const dentist: CalendarEvent = {
  id: 'a',
  calendar: 'Home',
  color: '#3d5a80',
  title: 'Dentist',
  start: new Date(2026, 11, 2, 9, 30),
  end: null,
  allDay: false,
  location: 'Room 1',
}

describe('TodayEvents', () => {
  it("marks each event with a dot in its calendar's colour, with its location", () => {
    const { container } = render(<TodayEvents events={[dentist]} />)
    expect(container.querySelector('.events__dot')).toHaveStyle({ backgroundColor: '#3d5a80' })
    expect(container.querySelector('.events__item--located')).toHaveTextContent('Room 1')
  })

  it('leaves locations out when told to', () => {
    const { container } = render(<TodayEvents events={[dentist]} locations={false} />)
    expect(container.querySelector('.events__where')).toBeNull()
    expect(container.querySelector('.events__item--located')).toBeNull()
  })
})

describe('WeekEvents', () => {
  it('colours event dots and leaves birthday dots to the stylesheet', () => {
    const { priority, ordinary } = weekRows(
      [dentist],
      [{ label: "Alex's birthday", date: new Date(2026, 11, 3), turning: null }],
      [],
    )
    const { container } = render(
      <WeekEvents rows={[...ordinary, ...priority]} now={new Date(2026, 10, 30)} />,
    )
    const [event, birthday] = container.querySelectorAll('.events__dot')
    expect(event).toHaveStyle({ backgroundColor: '#3d5a80' })
    expect(birthday).not.toHaveAttribute('style')
  })
})
