import type { Sky } from '@/data/weather'

const SUN = (
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </>
)
const CLOUD = <path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z" />
const HIGH_CLOUD = <path d="M7 15h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 8 3.5 3.5 0 0 0 7 15z" />

const SHAPES: Record<Sky, React.ReactNode> = {
  clear: SUN,
  partly: (
    <>
      <path d="M8 3v1.5M3.6 4.6l1 1M2 9h1.5M12.4 4.6l-1 1" />
      <path d="M5.3 10.6A3 3 0 0 1 10.6 7" />
      <path d="M8 19h9a3.5 3.5 0 0 0 .4-6.97A5 5 0 0 0 8 12.6 3.2 3.2 0 0 0 8 19z" />
    </>
  ),
  cloudy: CLOUD,
  fog: (
    <>
      {HIGH_CLOUD}
      <path d="M5 18h14M7 21h10" />
    </>
  ),
  drizzle: (
    <>
      {HIGH_CLOUD}
      <path d="M9 18v1M13 18v1M17 18v1" />
    </>
  ),
  rain: (
    <>
      {HIGH_CLOUD}
      <path d="M9 18l-1 3M13 18l-1 3M17 18l-1 3" />
    </>
  ),
  snow: (
    <>
      {HIGH_CLOUD}
      <path d="M9 18v.01M13 19v.01M17 18v.01M11 21v.01M15 21v.01" />
    </>
  ),
  storm: (
    <>
      {HIGH_CLOUD}
      <path d="M13 15l-2 3.5h3L12 22" />
    </>
  ),
}

const MOON = <path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z" />

// After dark a clear or partly cloudy sky shows the moon instead of the sun.
const NIGHT_SHAPES: Partial<Record<Sky, React.ReactNode>> = {
  clear: MOON,
  partly: (
    <>
      <path d="M9.6 3.2a3.6 3.6 0 0 0 4.6 4.6 4.2 4.2 0 1 1-4.6-4.6z" />
      <path d="M8 19h9a3.5 3.5 0 0 0 .4-6.97A5 5 0 0 0 8 12.6 3.2 3.2 0 0 0 8 19z" />
    </>
  ),
}

interface Props {
  sky: Sky
  night?: boolean
  className?: string
}

export default function WeatherIcon({ sky, night = false, className }: Props) {
  const nightShape = night ? NIGHT_SHAPES[sky] : undefined
  return (
    <svg
      className={`weather-icon weather-icon--${sky} ${nightShape ? 'weather-icon--night' : ''} ${className ?? ''}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {nightShape ?? SHAPES[sky]}
    </svg>
  )
}
