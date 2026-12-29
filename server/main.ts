import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app'
import { CalendarService } from './calendar/CalendarService'
import { ConfigStore } from './config/ConfigStore'
import { HeadlineService } from './headlines/HeadlineService'
import { paths } from './paths'
import { displayMode } from './photos/displayMode'
import { PhotoLibrary } from './photos/PhotoLibrary'
import { PhotoProcessor } from './photos/PhotoProcessor'
import { closeAll, stopOnSignals } from './shutdown'
import { readUpdateStatus, updateNote } from './update/status'
import { VERSION as version } from './version'

const fromRoot = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))

const dist = fromRoot('dist')

const { configFile, cache, photos: photosDir } = paths()
const config = new ConfigStore(configFile)
config.start()

const calendars = new CalendarService({ config, cacheDir: cache })
// Not awaited: the cached calendars are served while the first fetch runs.
void calendars.start().catch((error: unknown) => console.error('calendars failed to start', error))

const headlines = new HeadlineService({ config, cacheDir: cache })
void headlines.start().catch((error: unknown) => console.error('headlines failed to start', error))

function processorFor(mode: string): PhotoProcessor {
  const [maxWidth, maxHeight] = mode.split('x').map(Number)
  return new PhotoProcessor({ outDir: join(cache, 'photos'), maxWidth, maxHeight })
}

let mode = displayMode(config, cache)
const photos = new PhotoLibrary({ photosDir, cacheDir: cache, processor: processorFor(mode) })
config.onChange(({ display }) => {
  if (display.mode === mode) return
  mode = display.mode
  void photos
    .reset(processorFor(mode))
    .catch((error: unknown) => console.error('photos: reset failed', error))
})
// Not awaited: the last manifest is served while the first scan runs.
void photos.start().catch((error: unknown) => console.error('photos failed to start', error))

const app = createApp({
  config,
  staticDir: existsSync(dist) ? dist : null,
  version,
  agenda: calendars,
  photos,
  headlines,
  updateNote: () => updateNote(readUpdateStatus(cache), new Date()),
})
stopOnSignals(closeAll(app, [config, calendars, headlines, photos]))

// Loopback unless told otherwise: the container shares the host's network, and the LAN must not reach it.
const address = await app.listen({
  host: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 8080),
})
console.log(`glimly ${version} listening on ${address}`)
if (config.error()) console.warn(`config: ${config.error()}`)
