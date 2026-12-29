import { useMemo } from 'react'
import { skipToken, useQuery } from '@tanstack/react-query'
import { isStale, staleNotes } from '@/lib/freshness'
import { ModeSchedule } from '@/lib/schedule'
import { CalendarClient, type Agenda } from './calendar'
import { HeadlineClient } from './headlines'
import { HolidayClient } from './holidays'
import { PhotoClient } from './photos'
import { SettingsClient } from './settings'
import { WeatherClient, type Units } from './weather'

const MINUTE = 60_000

/**
 * How often the page asks again. Anything from the device's own server is asked every minute: it costs nothing,
 * and the server already refreshes on its own timers (calendars 5 min, feeds 30 min, photos when the folder
 * changes), so a slower page timer only adds to the wait. Outside services keep polite intervals.
 */
export const POLL_MS = {
  settings: MINUTE,
  agenda: MINUTE,
  headlines: MINUTE,
  photos: MINUTE,
  forecast: 15 * MINUTE,
  alerts: 5 * MINUTE,
  holidays: 6 * 60 * MINUTE,
} as const

export const clients = {
  calendar: new CalendarClient(),
  headlines: new HeadlineClient(),
  photos: new PhotoClient(),
  settings: new SettingsClient(),
}

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => clients.settings.settings(),
    refetchInterval: POLL_MS.settings,
    gcTime: Infinity,
    // The next poll is soon, and a retry's backoff would hide a config error until it ends.
    retry: false,
  })
}

/** The server's schedule, or the default one until settings first load. */
export function useSchedule(): ModeSchedule {
  const { data } = useSettings()
  return useMemo(() => (data ? ModeSchedule.fromSettings(data.schedule) : new ModeSchedule()), [data])
}

export function useUnits(): Units {
  return useSettings().data?.units ?? 'fahrenheit'
}

export function useAgenda() {
  return useQuery({
    queryKey: ['agenda'],
    queryFn: () => clients.calendar.agenda(),
    refetchInterval: POLL_MS.agenda,
  })
}

// Weather and holidays have no default place: they wait for the settings, and key on what they use.
export function useForecast() {
  const location = useSettings().data?.location
  const lat = location?.latitude
  const lon = location?.longitude
  return useQuery({
    queryKey: ['forecast', lat, lon],
    queryFn:
      lat === undefined || lon === undefined ? skipToken : () => new WeatherClient({ lat, lon }).forecast(),
    refetchInterval: POLL_MS.forecast,
  })
}

export function useWeatherAlerts() {
  const location = useSettings().data?.location
  const lat = location?.latitude
  const lon = location?.longitude
  const country = location?.country
  return useQuery({
    queryKey: ['weather-alerts', lat, lon, country],
    // The National Weather Service only covers the US.
    queryFn:
      lat === undefined || lon === undefined || country !== 'US'
        ? skipToken
        : () => new WeatherClient({ lat, lon }).alerts(),
    refetchInterval: POLL_MS.alerts,
  })
}

export function useHeadlines() {
  const enabled = useSettings().data?.headlines === true
  return useQuery({
    queryKey: ['headlines'],
    queryFn: () => clients.headlines.headlines(),
    enabled,
    refetchInterval: POLL_MS.headlines,
  })
}

export function usePhotos() {
  return useQuery({
    queryKey: ['photos'],
    queryFn: () => clients.photos.photos(),
    refetchInterval: POLL_MS.photos,
  })
}

export function useHolidays() {
  const holidays = useSettings().data?.holidays
  const countries = holidays?.countries
  const region = holidays?.region ?? null
  return useQuery({
    queryKey: ['holidays', countries, region],
    queryFn: countries ? () => new HolidayClient(countries, region).around(new Date()) : skipToken,
    refetchInterval: POLL_MS.holidays,
  })
}

/** When the calendar shown was read: the page asks the device every minute, but the device's own last read of
 * the calendars can be older. 0 with no data. */
export function agendaUpdatedAt(agenda: { dataUpdatedAt: number; data?: Agenda }): number {
  if (agenda.dataUpdatedAt === 0) return 0
  return Math.min(agenda.dataUpdatedAt, agenda.data?.checkedAt?.getTime() ?? Infinity)
}

/** What the screens say about old or missing data, and whether the weather shown is old. */
export function useStaleness(now: Date): { notes: string[]; weatherStale: boolean } {
  const forecast = useForecast()
  const agenda = useAgenda()
  const located = useSettings().data?.location !== undefined
  const weather = located ? { updatedAt: forecast.dataUpdatedAt, failed: forecast.isError } : null
  const calendar = { updatedAt: agendaUpdatedAt(agenda), failed: agenda.isError }
  return {
    notes: staleNotes(now, { Weather: weather, Calendar: calendar }),
    weatherStale: weather !== null && isStale(weather, now),
  }
}
