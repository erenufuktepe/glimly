import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { configSchema, parseConfigWithWarnings } from './config'

const docs = readFileSync(new URL('../docs/config.md', import.meta.url), 'utf8')

/** Every key under `schema`, in declaration order, as `section.key` or `list[].key`. */
function keyPaths(schema: z.core.$ZodType, prefix = ''): string[] {
  const { def } = (schema as z.core.$ZodTypes)._zod
  switch (def.type) {
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
      return keyPaths(def.innerType, prefix)
    case 'array':
      return keyPaths(def.element, `${prefix}[]`)
    case 'union':
      return [...new Set(def.options.flatMap((option) => keyPaths(option, prefix)))]
    case 'object':
      return Object.entries(def.shape).flatMap(([key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key
        return [path, ...keyPaths(value, path)]
      })
    case 'string':
    case 'number':
    case 'boolean':
    case 'enum':
      return []
    default:
      // It may hold keys: teach the walker about it before the docs can be trusted.
      throw new Error(`keyPaths: unknown schema type "${def.type}" at "${prefix}"`)
  }
}

describe('keyPaths', () => {
  it('looks inside nullable and union types, listing a shared key once', () => {
    const schema = z.object({
      a: z.object({ b: z.string() }).nullable(),
      c: z.union([z.object({ d: z.string() }), z.object({ d: z.number(), e: z.boolean() })]),
    })

    expect(keyPaths(schema)).toEqual(['a', 'a.b', 'c', 'c.d', 'c.e'])
  })

  it('refuses a type it cannot look inside, rather than skip its keys', () => {
    const schema = z.object({ a: z.record(z.string(), z.object({ b: z.string() })) })

    expect(() => keyPaths(schema)).toThrow('record')
  })
})

describe('docs/config.md', () => {
  it('has one table row per config key, in the order of the schema', () => {
    const documented = [...docs.matchAll(/^\| `([A-Za-z.[\]]+)` +\|/gm)].map(([, path]) => path)

    expect(documented).toEqual(keyPaths(configSchema))
  })

  it('has a full example that loads without warnings', () => {
    const example = /```yaml\r?\n([\s\S]*?)```/.exec(docs)?.[1] ?? ''

    expect(parseConfigWithWarnings(example).unknownKeys).toEqual([])
  })
})
