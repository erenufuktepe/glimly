import { agoLabel } from '@/lib/format'
import { STALE_AFTER_MS } from '@/lib/freshness'

interface Props {
  label: string
  updatedAt: number
  now: Date
}

// Only appears in a real outage; a fresh screen stays clean.
export default function StaleNote({ label, updatedAt, now }: Props) {
  if (updatedAt === 0 || now.getTime() - updatedAt < STALE_AFTER_MS) return null
  return (
    <div className="stale-note">
      {label} updated {agoLabel(updatedAt, now.getTime())}
    </div>
  )
}
