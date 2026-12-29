import { formatTemp, type Units } from '@/data/weather'
import { degrees } from '@/lib/format'

export function HighLow({ high, low, units }: { high: number; low: number; units: Units }) {
  return (
    <span className="high-low">
      {degrees(formatTemp(high, units))}{' '}
      <span className="high-low__low">{degrees(formatTemp(low, units))}</span>
    </span>
  )
}
