import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createHeicDecoder } from './heicWorker'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'glimly-heic-worker-'))
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('gives up on a decode that hangs, and decodes the next photo', async () => {
  // Spins forever on a first byte of 0, else answers one transparent pixel.
  const decoder = join(dir, 'decoder.cjs')
  writeFileSync(
    decoder,
    `module.exports = async ({ buffer }) => {
      if (buffer[0] === 0) for (;;) {}
      return { width: 1, height: 1, data: new Uint8ClampedArray(4) }
    }`,
  )
  const decode = createHeicDecoder({ decoder, timeoutMs: 300 })

  const hung = decode(new Uint8Array([0]))
  const next = decode(new Uint8Array([1]))

  await expect(hung).rejects.toThrow('HEIC decode took longer than 300 ms')
  await expect(next).resolves.toMatchObject({ width: 1, height: 1 })
})
