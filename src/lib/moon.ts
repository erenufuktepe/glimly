// A new moon to count from (2000-01-06 18:14 UTC) and the mean length of a lunar month.
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14)
const SYNODIC_DAYS = 29.530588853
const DAY_MS = 86_400_000

const NAMES = [
  'New moon',
  'Waxing crescent',
  'First quarter',
  'Waxing gibbous',
  'Full moon',
  'Waning gibbous',
  'Last quarter',
  'Waning crescent',
]

export interface MoonPhase {
  /** 0 = new, 0.5 = full, back to 1. */
  age: number
  /** Lit share of the disc, 0..1. */
  lit: number
  name: string
  waxing: boolean
}

export function moonPhase(date: Date): MoonPhase {
  const cycles = (date.getTime() - NEW_MOON_MS) / DAY_MS / SYNODIC_DAYS
  const age = cycles - Math.floor(cycles)
  return {
    age,
    lit: (1 - Math.cos(2 * Math.PI * age)) / 2,
    // Eight names, each centred on its moment: new moon covers the last and first sixteenth.
    name: NAMES[Math.round(age * 8) % 8],
    waxing: age < 0.5,
  }
}
