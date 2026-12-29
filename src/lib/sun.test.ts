import { isDark, sunPhase } from './sun'

const at = (hours: number, minutes = 0) => new Date(2026, 11, 7, hours, minutes)
const sun = { sunrise: at(7, 12), sunset: at(16, 52) }

describe('sunPhase', () => {
  it('follows the day around the sun times', () => {
    expect(sunPhase(at(6, 30), sun)).toBe('night')
    expect(sunPhase(at(6, 50), sun)).toBe('dawn')
    expect(sunPhase(at(7, 50), sun)).toBe('dawn')
    expect(sunPhase(at(12), sun)).toBe('day')
    expect(sunPhase(at(16, 0), sun)).toBe('golden')
    expect(sunPhase(at(17, 10), sun)).toBe('dusk')
    expect(sunPhase(at(18), sun)).toBe('night')
  })

  it('stays plain daytime without sun times', () => {
    expect(sunPhase(at(18), undefined)).toBe('day')
  })
})

describe('isDark', () => {
  it('is dark between sunset and sunrise', () => {
    expect(isDark(at(6, 30), sun)).toBe(true)
    expect(isDark(at(12), sun)).toBe(false)
    expect(isDark(at(16, 52), sun)).toBe(true)
    expect(isDark(at(20), undefined)).toBe(false)
  })
})
