import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type decodeHeic from 'heic-decode'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PhotoProcessor } from './PhotoProcessor'

const HEIC = fileURLToPath(new URL('./fixtures/two-tone.heic', import.meta.url))

// A decoder that hogs whatever thread runs it, as libheif does with a 12-megapixel photo.
vi.mock('heic-decode', async (importOriginal) => {
  const real = (await importOriginal<{ default: typeof decodeHeic }>()).default
  return {
    default: (input: Parameters<typeof decodeHeic>[0]) => {
      const until = Date.now() + 600
      while (Date.now() < until) {
        /* busy */
      }
      return real(input)
    },
  }
})

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'glimly-heic-'))
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('keeps the server responsive while a HEIC decodes', async () => {
  const source = join(dir, 'photo.heic')
  copyFileSync(HEIC, source)
  const processor = new PhotoProcessor({ outDir: join(dir, 'out'), maxWidth: 2560, maxHeight: 1440 })
  let last = performance.now()
  let longestGap = 0
  const timer = setInterval(() => {
    const now = performance.now()
    longestGap = Math.max(longestGap, now - last)
    last = now
  }, 10)

  try {
    expect(await processor.process(source)).toMatchObject({ width: 640, height: 480 })
  } finally {
    clearInterval(timer)
  }

  expect(longestGap).toBeLessThan(300)
})
