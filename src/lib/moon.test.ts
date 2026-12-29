import { moonPhase } from './moon'

describe('moonPhase', () => {
  it('knows a real new moon (the 8 April 2024 eclipse)', () => {
    const phase = moonPhase(new Date(Date.UTC(2024, 3, 8, 18, 21)))
    expect(Math.min(phase.age, 1 - phase.age)).toBeLessThan(0.02)
    expect(phase.name).toBe('New moon')
    expect(phase.lit).toBeLessThan(0.01)
  })

  it('knows a real full moon (17 September 2024)', () => {
    const phase = moonPhase(new Date(Date.UTC(2024, 8, 18, 2, 34)))
    expect(phase.name).toBe('Full moon')
    expect(phase.lit).toBeGreaterThan(0.99)
  })

  it('names the waxing and waning halves', () => {
    const newMoon = Date.UTC(2024, 3, 8, 18, 21)
    const at = (days: number) => moonPhase(new Date(newMoon + days * 86_400_000))
    expect(at(4)).toMatchObject({ name: 'Waxing crescent', waxing: true })
    expect(at(7.4).name).toBe('First quarter')
    expect(at(11).name).toBe('Waxing gibbous')
    expect(at(18)).toMatchObject({ name: 'Waning gibbous', waxing: false })
    expect(at(22.1).name).toBe('Last quarter')
    expect(at(26).name).toBe('Waning crescent')
  })
})
