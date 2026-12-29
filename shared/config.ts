import { LineCounter, parseDocument } from 'yaml'
import { z } from 'zod'

export class ConfigError extends Error {
  override name = 'ConfigError'
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected a 24-hour time such as "06:30"')

/** A word the host scripts can read back from `key=value` lines: no spaces, quotes or shell characters. */
const word = z.string().regex(/^[A-Za-z0-9._-]+$/, 'expected letters, digits, ".", "_" or "-" only')

const link = z.url({
  protocol: /^(https?|webcal|file)$/,
  error: 'expected an https, http, webcal or file URL',
})

function isTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const location = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.string().refine(isTimezone, 'expected a timezone such as America/Chicago'),
  country: z.string().regex(/^[A-Z]{2}$/, 'expected a 2-letter country code such as US'),
})

const calendar = z.object({
  name: z.string().min(1),
  url: link,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected a colour such as "#e07a5f"'),
  birthdays: z.boolean().default(false),
  ages: z.boolean().default(false),
})

const slots = z.object({
  morning: time.optional(),
  day: time.optional(),
  evening: time.optional(),
  windDown: time.optional(),
  off: time.optional(),
})

const schedule = slots
  .extend({ weekend: slots.optional() })
  .refine(
    ({ weekend: _weekend, ...week }) => Object.values(week).some(Boolean),
    'needs at least one of morning, day, evening, windDown, off',
  )

export const configSchema = z.object({
  location,
  units: z.enum(['fahrenheit', 'celsius']).default('fahrenheit'),
  calendars: z.array(calendar).default([]),
  holidays: z
    .object({
      countries: z
        .array(
          z
            .string()
            .toUpperCase()
            .regex(/^[A-Z]{2}$/, 'expected a 2-letter country code such as US'),
        )
        .default([]),
      region: z.string().optional(),
    })
    .prefault({}),
  headlines: z
    .object({ feeds: z.array(link).default([]), count: z.int().min(1).max(10).default(5) })
    .optional(),
  schedule,
  updates: z.enum(['auto', 'manual']).default('auto'),
  version: word.default('stable'),
  display: z
    .object({
      output: word.default('auto'),
      mode: z
        .string()
        .regex(/^[1-9]\d*x[1-9]\d*$/, 'expected a size such as 2560x1440')
        .default('2560x1440'),
    })
    .prefault({}),
  share: z
    .object({ guest: z.boolean().default(false), configShare: z.boolean().default(false) })
    .prefault({}),
})

export type GlimlyConfig = z.infer<typeof configSchema>

/** Errors and warnings reach `/api/settings` and the log, which must never carry a calendar or feed link. */
export function redact(message: string): string {
  return message.replace(/\b(https?|webcal|file):\S+/gi, '<link>')
}

function configError(message: string): ConfigError {
  return new ConfigError(redact(message))
}

function readYaml(text: string): unknown {
  const lineCounter = new LineCounter()
  // Pretty errors quote the offending line, which may hold a link.
  const document = parseDocument(text, { lineCounter, prettyErrors: false })
  const [error] = document.errors
  if (error) {
    throw configError(`invalid YAML at line ${lineCounter.linePos(error.pos[0]).line}: ${error.message}`)
  }
  try {
    return document.toJS()
  } catch (cause) {
    throw configError(`invalid YAML: ${(cause as Error).message}`)
  }
}

/** A key with no value (say, every entry commented out) parses as null: drop it, so the default applies. */
function withoutEmptyKeys(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map(withoutEmptyKeys)
  if (typeof raw !== 'object' || raw === null) return raw
  return Object.fromEntries(
    Object.entries(raw)
      .filter(([, value]) => value !== null)
      .map(([key, value]) => [key, withoutEmptyKeys(value)]),
  )
}

/** Dotted paths of the keys in `raw` that the schema stripped from `parsed`. */
function strippedKeys(raw: unknown, parsed: unknown, prefix = ''): string[] {
  if (typeof raw !== 'object' || raw === null) return []
  const kept = parsed as Record<string, unknown>
  return Object.entries(raw).flatMap(([key, value]) => {
    const path = `${prefix}${redact(key)}`
    return Object.hasOwn(kept, key) ? strippedKeys(value, kept[key], `${path}.`) : [path]
  })
}

/**
 * Unknown keys are not an error: after a rollback an older release must still start on a newer config.
 */
export function parseConfigWithWarnings(text: string): { config: GlimlyConfig; unknownKeys: string[] } {
  const raw = withoutEmptyKeys(readYaml(text))
  const result = configSchema.safeParse(raw)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`,
    )
    throw configError(problems.join('; '))
  }
  return { config: result.data, unknownKeys: strippedKeys(raw, result.data) }
}

export function parseConfig(text: string): GlimlyConfig {
  return parseConfigWithWarnings(text).config
}
