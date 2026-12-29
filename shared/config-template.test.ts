import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseConfigWithWarnings } from './config'

const template = readFileSync(new URL('../host/templates/glimly.example.yaml', import.meta.url), 'utf8')

/** The template with its commented-out settings switched on: `#key:` and `#  nested` lines, not prose. */
const uncommented = template.replace(/^#(?=[a-z]+:| {2})/gm, '')

describe('the starter glimly.yaml', () => {
  it('loads as it is, with no calendars or headlines', () => {
    const { config, unknownKeys } = parseConfigWithWarnings(template)

    expect(unknownKeys).toEqual([])
    expect(config.calendars).toEqual([])
    expect(config.headlines).toBeFalsy()
  })

  it('still loads with every commented example switched on', () => {
    const { config, unknownKeys } = parseConfigWithWarnings(uncommented)

    expect(unknownKeys).toEqual([])
    expect(config.calendars.map(({ name }) => name)).toEqual(['Family', 'Birthdays'])
    expect(config.holidays?.region).toBe('US-IL')
    expect(config.headlines?.count).toBe(5)
  })
})
