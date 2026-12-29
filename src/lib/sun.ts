export type SunPhase = 'night' | 'dawn' | 'day' | 'golden' | 'dusk'

export interface SunTimes {
  sunrise: Date
  sunset: Date
}

const MINUTE = 60_000
const DAWN_BEFORE = 30 * MINUTE
const DAWN_AFTER = 45 * MINUTE
const GOLDEN_BEFORE = 60 * MINUTE
const DUSK_AFTER = 45 * MINUTE

/** Where the sun is relative to today's sunrise and sunset; plain daytime without sun times. */
export function sunPhase(now: Date, sun: SunTimes | undefined): SunPhase {
  if (!sun) return 'day'
  const t = now.getTime()
  const rise = sun.sunrise.getTime()
  const set = sun.sunset.getTime()
  if (t < rise - DAWN_BEFORE) return 'night'
  if (t < rise + DAWN_AFTER) return 'dawn'
  if (t < set - GOLDEN_BEFORE) return 'day'
  if (t < set) return 'golden'
  if (t < set + DUSK_AFTER) return 'dusk'
  return 'night'
}

/** Between sunset and sunrise; daytime without sun times. */
export function isDark(now: Date, sun: SunTimes | undefined): boolean {
  if (!sun) return false
  return now < sun.sunrise || now >= sun.sunset
}
