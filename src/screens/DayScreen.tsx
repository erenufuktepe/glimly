import GlassBar from '@/components/GlassBar'
import HolidayNote from '@/components/HolidayNote'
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
import { dayBar } from './glassPages'

export default function DayScreen({ now }: { now: Date }) {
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
        content={dayBar(now, units, agenda.data, report)}
        alerts={alerts.data}
        clockNote={<HolidayNote holidays={holidays.data?.on(now)} />}
        staleNotes={stale.notes}
        weatherStale={stale.weatherStale}
      />
    </main>
  )
}
