import { render } from '@testing-library/react'
import type { BarContent } from '@/screens/glassPages'
import GlassBar from './GlassBar'

const now = new Date(2027, 4, 12, 11, 30)
const content: BarContent = {
  weather: { sky: 'cloudy', night: false, big: '61°', note: null },
  events: [{ label: 'Next', time: '4:00 PM', title: 'Swim lesson', tone: 'next' }],
}

describe('GlassBar', () => {
  it('stacks tonight and tomorrow, with a count of what follows', () => {
    const evening: BarContent = {
      weather: null,
      events: [
        { label: 'Tonight', time: '6:30 PM', title: 'Dinner', tone: 'tonight', more: 2 },
        { label: 'Tomorrow', time: null, title: 'Nothing on the calendar', tone: 'tomorrow', more: 0 },
      ],
    }
    const { container, getByText } = render(<GlassBar now={now} content={evening} />)
    expect(container.querySelector('.glass-bar__events--stacked')).not.toBeNull()
    expect(getByText('+2')).toBeTruthy()
    expect(container.querySelectorAll('.glass-bar__more')).toHaveLength(1)
  })

  it('stays clean while the data is fresh', () => {
    const { container } = render(<GlassBar now={now} content={content} />)
    expect(container.querySelector('.glass-stale')).toBeNull()
    expect(container.querySelector('.glass-bar__weather--stale')).toBeNull()
  })

  it('says what is old under the bar, and dims old weather', () => {
    const { container, getByText } = render(
      <GlassBar
        now={now}
        content={content}
        staleNotes={['Weather updated 4 h ago', 'Calendar updated 3 h ago']}
        weatherStale
      />,
    )
    expect(getByText('Weather updated 4 h ago · Calendar updated 3 h ago')).toBeTruthy()
    expect(container.querySelector('.glass-bar__weather--stale')).not.toBeNull()
  })
})
