import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import type { DisplaySettings, RenderedInfo, VersionInfo } from '../shared/api'
import type { GlimlyConfig } from '../shared/config'
import { DEFAULT_DAYS, type AgendaSource } from './calendar/CalendarService'
import type { ConfigStore } from './config/ConfigStore'
import type { HeadlineSource } from './headlines/HeadlineService'
import type { PhotoSource } from './photos/PhotoLibrary'

export interface Render {
  at: Date
  mode: string
}

declare module 'fastify' {
  interface FastifyInstance {
    /** The kiosk's last `POST /api/rendered`, or null before the first one. */
    rendered(): Render | null
  }
}

interface AppDeps {
  config: ConfigStore
  /** Absolute path of the built web app, or null to serve the API only. */
  staticDir: string | null
  version: string
  agenda?: AgendaSource
  photos?: PhotoSource
  headlines?: HeadlineSource
  /** The rolled-back update to note, read on every settings request. */
  updateNote?: () => string | null
}

/** Picks field by field: calendar and feed links must never leave the server. */
export function toDisplaySettings(
  config: GlimlyConfig,
  error: string | null,
  updateNote: string | null = null,
): DisplaySettings {
  const { weekend, ...weekday } = config.schedule
  return {
    location: config.location,
    units: config.units,
    holidays: { countries: config.holidays.countries, region: config.holidays.region ?? null },
    schedule: { weekday, weekend: { ...weekday, ...weekend } },
    calendars: config.calendars.map(({ name, color }) => ({ name, color })),
    headlines: (config.headlines?.feeds.length ?? 0) > 0,
    configError: error,
    updateNote,
  }
}

export function createApp({
  config,
  staticDir,
  version,
  agenda,
  photos,
  headlines,
  updateNote = () => null,
}: AppDeps): FastifyInstance {
  const app = Fastify({ logger: { level: 'error' } })
  // One app per process, so this is per server start.
  const bootId = randomUUID()
  let lastRender: Render | null = null
  app.decorate('rendered', () => lastRender)

  app.get('/api/settings', (_request, reply) => {
    let current: GlimlyConfig
    try {
      current = config.current()
    } catch {
      return reply.code(503).send({ configError: config.error() })
    }
    return toDisplaySettings(current, config.error(), updateNote())
  })

  if (agenda) {
    app.get<{ Querystring: { days: number } }>(
      '/api/agenda',
      {
        schema: {
          querystring: {
            type: 'object',
            properties: { days: { type: 'integer', minimum: 1, maximum: 31, default: DEFAULT_DAYS } },
          },
        },
      },
      (request, reply) => {
        try {
          config.current()
        } catch {
          return reply.code(503).send({ configError: config.error() })
        }
        return agenda.agenda(request.query.days)
      },
    )
  }

  if (headlines) {
    app.get('/api/headlines', (_request, reply) => {
      try {
        config.current()
      } catch {
        return reply.code(503).send({ configError: config.error() })
      }
      return headlines.headlines()
    })
  }

  if (photos) {
    app.get('/api/photos', (_request, reply) => {
      void reply.header('Cache-Control', 'no-cache')
      return photos.manifest()
    })

    app.get<{ Params: { file: string } }>('/photos/:file', async (request, reply) => {
      const path = photos.fileFor(request.params.file)
      // Read whole: a stream would hold the file open while a rescan deletes it.
      const bytes = path && (await readFile(path).catch(() => null))
      if (!bytes) return reply.callNotFound()
      // Named after the source's bytes, so a name never stands for another photo.
      return reply.type('image/webp').header('Cache-Control', 'public, max-age=604800, immutable').send(bytes)
    })
  }

  app.get('/api/version', (): VersionInfo => ({ version, bootId }))

  app.get('/api/health', () => ({ ok: true }))

  app.get('/api/rendered', (): RenderedInfo => ({
    at: lastRender?.at.toISOString() ?? null,
    mode: lastRender?.mode ?? null,
  }))

  app.post<{ Body: { mode: string } }>(
    '/api/rendered',
    { schema: { body: { type: 'object', required: ['mode'], properties: { mode: { type: 'string' } } } } },
    (request, reply) => {
      lastRender = { at: new Date(), mode: request.body.mode }
      return reply.code(204).send()
    },
  )

  // Unknown paths, `/api/*` included, get Fastify's JSON 404. The web app has no client router.
  if (staticDir) void app.register(fastifyStatic, { root: staticDir })

  return app
}
