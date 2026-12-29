import { lazy, Suspense, useEffect } from 'react'
import ConfigNote from '@/components/ConfigNote'
import ErrorBoundary from '@/components/ErrorBoundary'
import { clients, useSchedule, useSettings } from '@/data/queries'
import { NoConfigError } from '@/data/settings'
import { ReleaseWatcher } from '@/lib/releaseWatch'
import type { Mode } from '@/lib/schedule'
import { canonicalTimeZone, deviceTimeZone } from '@/lib/timeZone'
import { useNow } from '@/lib/useNow'

const SCREENS = {
  morning: lazy(() => import('@/screens/MorningScreen')),
  day: lazy(() => import('@/screens/DayScreen')),
  evening: lazy(() => import('@/screens/EveningScreen')),
  windDown: lazy(() => import('@/screens/WindDownScreen')),
}

const RELEASE_CHECK_MS = 5 * 60_000

// `?mode=day` pins a screen, for checking a layout outside its hours.
function pinnedMode(): Mode | null {
  const value = new URLSearchParams(window.location.search).get('mode')
  return value && (value in SCREENS || value === 'off') ? (value as Mode) : null
}

// Sits beside the screen inside its Suspense and ErrorBoundary, so it runs only once that screen is drawn.
function RenderPing({ mode }: { mode: Mode }) {
  useEffect(() => {
    // Nothing to do if it fails: the next mode change sends another.
    clients.settings.rendered(mode).catch(() => {})
  }, [mode])
  return null
}

interface NoteInputs {
  configError: string | null | undefined
  updateNote: string | null | undefined
  configZone: string | undefined
  mode: Mode
}

/**
 * The one note to show in the corner: a config error, else a rolled-back update (Morning only), else a device
 * time zone the config disagrees with.
 */
function setupNote({ configError, updateNote, configZone, mode }: NoteInputs): string | null {
  if (configError) return `Config error: ${configError.split('\n')[0]}`
  if (updateNote && mode === 'morning') return updateNote
  const deviceZone = deviceTimeZone()
  if (configZone && canonicalTimeZone(configZone) !== canonicalTimeZone(deviceZone))
    return `This device's time zone (${deviceZone}) differs from the config (${configZone})`
  return null
}

export default function App() {
  const now = useNow()
  const schedule = useSchedule()
  const settings = useSettings()
  const configError =
    settings.error instanceof NoConfigError ? settings.error.configError : settings.data?.configError
  const mode = pinnedMode() ?? schedule.modeAt(now)
  const note = setupNote({
    configError,
    updateNote: settings.data?.updateNote,
    configZone: settings.data?.location.timezone,
    mode,
  })

  useEffect(() => ReleaseWatcher.fromDocument().start(RELEASE_CHECK_MS, () => window.location.reload()), [])

  const Screen = mode === 'off' ? null : SCREENS[mode]
  return (
    <>
      <ErrorBoundary key={mode}>
        <Suspense fallback={<main className="screen off" />}>
          {Screen ? <Screen now={now} /> : <main className="screen off" />}
          {/* Only once settings load: the ping means the page works, not just its default schedule. */}
          {settings.data && <RenderPing mode={mode} />}
        </Suspense>
      </ErrorBoundary>
      {note && <ConfigNote text={note} />}
    </>
  )
}
