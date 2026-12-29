import type { MoonPhase } from '@/lib/moon'

const R = 9

/** The disc dimly, with its lit part drawn as an outer half circle closed by the terminator ellipse. */
export default function MoonIcon({ phase, className }: { phase: MoonPhase; className?: string }) {
  const rx = R * Math.abs(1 - 2 * phase.lit)
  const crescent = phase.lit < 0.5
  const outer = phase.waxing ? 1 : 0
  const inner = phase.waxing === crescent ? 0 : 1
  return (
    <svg className={`moon-icon ${className ?? ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r={R} className="moon-icon__dark" />
      <path
        className="moon-icon__lit"
        d={`M12 ${12 - R} A${R} ${R} 0 0 ${outer} 12 ${12 + R} A${rx.toFixed(2)} ${R} 0 0 ${inner} 12 ${12 - R} Z`}
      />
    </svg>
  )
}
