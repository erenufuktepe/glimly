import GlassBar from '@/components/GlassBar'
import Slideshow from '@/components/Slideshow'
import {
  useAgenda,
  useForecast,
  useHolidays,
  usePhotos,
  useStaleness,
  useUnits,
  useWeatherAlerts,
} from '@/data/queries'
import { sunPhase } from '@/lib/sun'
import { eveningBar } from './glassPages'

export default function EveningScreen({ now }: { now: Date }) {
  const agenda = useAgenda()
  const forecast = useForecast()
  const alerts = useWeatherAlerts()
  const photos = usePhotos()
  const holidays = useHolidays()
  const units = useUnits()
  const stale = useStaleness(now)

  const report = forecast.data

  return (
    <main className="screen">
      <Slideshow photos={photos.data ?? []} sun={sunPhase(now, report?.today(now))} />
      <GlassBar
        now={now}
        content={eveningBar(now, units, agenda.data, holidays.data, report)}
        alerts={alerts.data}
        staleNotes={stale.notes}
        weatherStale={stale.weatherStale}
      />
    </main>
  )
}
