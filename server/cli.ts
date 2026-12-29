#!/usr/bin/env node
/**
 * `glimly-cli`: answers the host's scripts (updater, setup, timers) from `glimly.yaml`, so bash never parses
 * YAML. One `key=value` or event per line on stdout. Never prints a calendar or feed link.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseConfigWithWarnings, type GlimlyConfig } from '../shared/config'
import { paths } from './paths'

export interface CliResult {
  code: number
  stdout: string
  stderr: string
}

type Slots = GlimlyConfig['schedule']

const REBOOT_BEFORE_MINUTES = 10
const DAY_MINUTES = 24 * 60

const toMinutes = (time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}
const toTime = (minutes: number) => {
  const wrapped = (minutes + DAY_MINUTES) % DAY_MINUTES
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`
}

/**
 * On at the first screen after `off`, going round the clock (the earliest screen when there is no `off`), off at
 * `off`, reboot shortly before it turns on. A reboot that falls on the evening before is marked `prev`.
 */
function timersFor(day: 'weekday' | 'weekend', { morning, day: daytime, evening, windDown, off }: Slots) {
  const lines: string[] = []
  const starts = [morning, daytime, evening, windDown].filter((time) => time !== undefined).map(toMinutes)
  const offAt = off === undefined ? 0 : toMinutes(off)
  const sinceOff = (start: number) => (start - offAt + DAY_MINUTES) % DAY_MINUTES
  const on = starts.length > 0 ? starts.reduce((a, b) => (sinceOff(b) < sinceOff(a) ? b : a)) : null
  if (on !== null) lines.push(`${day} on ${toTime(on)}`)
  if (off) lines.push(`${day} off ${off}`)
  if (on !== null) {
    const reboot = on - REBOOT_BEFORE_MINUTES
    lines.push(`${day} reboot ${toTime(reboot)}${reboot < 0 ? ' prev' : ''}`)
  }
  return lines
}

const COMMANDS: Record<string, (config: GlimlyConfig) => string[]> = {
  'update-plan': ({ updates, version }) => [`updates=${updates}`, `version=${version}`],
  timers: ({ schedule: { weekend, ...weekday } }) => [
    ...timersFor('weekday', weekday),
    ...timersFor('weekend', { ...weekday, ...weekend }),
  ],
  display: ({ display }) => [`output=${display.output}`, `mode=${display.mode}`],
  share: ({ share }) => [`guest=${share.guest}`, `configShare=${share.configShare}`],
  timezone: ({ location }) => [`timezone=${location.timezone}`],
}

const USAGE = `usage: glimly-cli <${Object.keys(COMMANDS).join('|')}>\n`

/** Exit 0 with the answer, 1 for a command it does not know, 2 for a config that is missing or invalid. */
export function runCli(args: string[], env: NodeJS.ProcessEnv = process.env): CliResult {
  const [name] = args
  // `hasOwn`: `toString` is not a command.
  if (args.length !== 1 || !Object.hasOwn(COMMANDS, name)) return { code: 1, stdout: '', stderr: USAGE }
  const command = COMMANDS[name]
  const { configFile } = paths(env.GLIMLY_HOME ?? join(homedir(), 'glimly'))
  let text: string
  try {
    text = readFileSync(configFile, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const reason =
      code === 'ENOENT'
        ? `no config at ${configFile}`
        : `cannot read ${configFile}: ${code ?? 'unknown error'}`
    return { code: 2, stdout: '', stderr: `glimly-cli: ${reason}\n` }
  }
  let parsed: ReturnType<typeof parseConfigWithWarnings>
  try {
    parsed = parseConfigWithWarnings(text)
  } catch (error) {
    // Already redacted: a config error never carries a link.
    return { code: 2, stdout: '', stderr: `glimly-cli: config: ${(error as Error).message}\n` }
  }
  const warning =
    parsed.unknownKeys.length > 0
      ? `glimly-cli: ignoring unknown config keys: ${parsed.unknownKeys.join(', ')}\n`
      : ''
  return {
    code: 0,
    stdout: command(parsed.config)
      .map((line) => `${line}\n`)
      .join(''),
    stderr: warning,
  }
}

function isMain(): boolean {
  const script = process.argv[1]
  if (!script) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(script)).href
  } catch {
    return false
  }
}

if (isMain()) {
  const { code, stdout, stderr } = runCli(process.argv.slice(2))
  process.stdout.write(stdout)
  process.stderr.write(stderr)
  process.exitCode = code
}
