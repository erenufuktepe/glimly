import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCli } from './cli'

const location = 'location: { latitude: 41.88, longitude: -87.63, timezone: America/Chicago, country: US }\n'
const secret = 'https://example.com/private/family.ics'

describe('glimly-cli', () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'glimly-cli-'))
  })

  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const configure = (yaml: string) => {
    mkdirSync(join(home, 'config'), { recursive: true })
    writeFileSync(join(home, 'config', 'glimly.yaml'), yaml)
  }
  const run = (...args: string[]) => runCli(args, { GLIMLY_HOME: home })

  it('lists the screen timers for weekdays and weekends', () => {
    configure(
      `${location}schedule: { morning: "06:30", day: "09:00", off: "23:00", weekend: { morning: "08:00" } }\n`,
    )

    expect(run('timers')).toEqual({
      code: 0,
      stdout: [
        'weekday on 06:30',
        'weekday off 23:00',
        'weekday reboot 06:20',
        'weekend on 08:00',
        'weekend off 23:00',
        'weekend reboot 07:50',
        '',
      ].join('\n'),
      stderr: '',
    })
  })

  it("accepts setup.sh's starter config without warnings", () => {
    configure(
      readFileSync(join(import.meta.dirname, '..', 'host', 'templates', 'glimly.example.yaml'), 'utf8'),
    )

    for (const command of ['timers', 'display', 'share', 'timezone', 'update-plan']) {
      const result = run(command)
      expect(result.code).toBe(0)
      expect(result.stderr).toBe('')
    }
    expect(run('timers').stdout).toContain('weekend on 08:00')
    expect(run('share').stdout).toBe('guest=false\nconfigShare=false\n')
  })

  it('turns on at the first slot after off, going round the clock', () => {
    configure(`${location}schedule: { morning: "06:30", day: "09:00", windDown: "00:00", off: "01:00" }\n`)

    expect(run('timers').stdout).toBe(
      [
        'weekday on 06:30',
        'weekday off 01:00',
        'weekday reboot 06:20',
        'weekend on 06:30',
        'weekend off 01:00',
        'weekend reboot 06:20',
        '',
      ].join('\n'),
    )
  })

  it('turns on at the earliest slot without an off, and marks a reboot on the evening before', () => {
    configure(`${location}schedule: { evening: "17:00", day: "00:05" }\n`)

    expect(run('timers').stdout).toBe(
      [
        'weekday on 00:05',
        'weekday reboot 23:55 prev',
        'weekend on 00:05',
        'weekend reboot 23:55 prev',
        '',
      ].join('\n'),
    )
  })

  it('has no on or reboot for a day that is only off', () => {
    configure(`${location}schedule: { off: "23:00" }\n`)

    expect(run('timers').stdout).toBe('weekday off 23:00\nweekend off 23:00\n')
  })

  it('gives the update plan, defaults included', () => {
    configure(`${location}schedule: { day: "09:00" }\n`)
    expect(run('update-plan').stdout).toBe('updates=auto\nversion=stable\n')

    configure(`${location}schedule: { day: "09:00" }\nupdates: manual\nversion: "1.4.0"\n`)
    expect(run('update-plan').stdout).toBe('updates=manual\nversion=1.4.0\n')
  })

  it('gives the display, share switches and time zone', () => {
    configure(
      `${location}schedule: { day: "09:00" }\ndisplay: { output: HDMI-A-2, mode: 1920x1080 }\nshare: { guest: true }\n`,
    )

    expect(run('display').stdout).toBe('output=HDMI-A-2\nmode=1920x1080\n')
    expect(run('share').stdout).toBe('guest=true\nconfigShare=false\n')
    expect(run('timezone').stdout).toBe('timezone=America/Chicago\n')
  })

  it('exits 2 for invalid YAML without printing a link', () => {
    configure(`${location}calendars:\n  - { name: Home, url: "${secret}", color: "#e07a5f"\n`)

    const result = run('timers')

    expect(result.code).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('invalid YAML')
    expect(result.stderr).not.toContain('example.com')
  })

  it('exits 2 for a config that is missing', () => {
    const result = run('display')

    expect(result.code).toBe(2)
    expect(result.stderr).toContain('no config at')
  })

  it('warns about unknown keys and still answers', () => {
    configure(`${location}schedule: { day: "09:00" }\nshiny: true\n`)

    expect(run('timezone')).toEqual({
      code: 0,
      stdout: 'timezone=America/Chicago\n',
      stderr: 'glimly-cli: ignoring unknown config keys: shiny\n',
    })
  })

  it('names the error when the config cannot be read for another reason', () => {
    mkdirSync(join(home, 'config', 'glimly.yaml'), { recursive: true })

    const result = run('display')

    expect(result.code).toBe(2)
    expect(result.stderr).toMatch(/cannot read .*glimly\.yaml: E[A-Z]+/)
    expect(result.stderr).not.toContain('no config at')
  })

  it('exits 1 with usage for an unknown command', () => {
    configure(`${location}schedule: { day: "09:00" }\n`)

    for (const result of [run('nope'), run()]) {
      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('usage: glimly-cli')
    }
  })
})
