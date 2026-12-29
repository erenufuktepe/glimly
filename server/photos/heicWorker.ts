import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

export interface DecodedHeic {
  width: number
  height: number
  /** RGBA, 4 bytes a pixel. */
  data: Uint8ClampedArray
}

/*
 * libheif's WASM decode holds the thread it runs on for seconds on a phone photo, and the updater takes a
 * stalled `/api/health` for a broken release. Inline CommonJS, so the same code runs under tsx, in tests and
 * from the esbuild bundle without a second entry point.
 */
const WORKER = `
const { parentPort, workerData } = require('node:worker_threads')
const decode = require(workerData.decoder)
decode({ buffer: workerData.bytes }).then(
  ({ width, height, data }) => parentPort.postMessage({ width, height, data }, [data.buffer]),
  (error) => parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) }),
)
`

const TIMEOUT_MS = 60_000

/**
 * Decodes in a worker thread, one photo at a time, so a burst of uploads does not hold a decoder each. A decode
 * that outlasts `timeoutMs` is stopped and rejected, so the photos after it still get their turn.
 */
export function createHeicDecoder({
  // Resolved here, where node_modules is known: an eval worker resolves from the working directory.
  decoder = createRequire(import.meta.url).resolve('heic-decode'),
  timeoutMs = TIMEOUT_MS,
}: { decoder?: string; timeoutMs?: number } = {}): (bytes: Uint8Array) => Promise<DecodedHeic> {
  let queue: Promise<unknown> = Promise.resolve()
  return (bytes) => {
    const next = queue.then(() => decodeInWorker(bytes, decoder, timeoutMs))
    queue = next.catch(() => {})
    return next
  }
}

export const decodeHeic = createHeicDecoder()

function decodeInWorker(bytes: Uint8Array, decoder: string, timeoutMs: number): Promise<DecodedHeic> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, { eval: true, workerData: { decoder, bytes } })
    let settled = false
    const settle = (finish: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      finish()
    }
    const timer = setTimeout(() => {
      settle(() => reject(new Error(`HEIC decode took longer than ${timeoutMs} ms`)))
      void worker.terminate()
    }, timeoutMs)
    worker.once('message', (message: DecodedHeic | { error: string }) =>
      settle(() => ('error' in message ? reject(new Error(message.error)) : resolve(message))),
    )
    worker.once('error', (error) => settle(() => reject(error)))
    worker.once('exit', (code) => settle(() => reject(new Error(`HEIC decoder exited with code ${code}`))))
  })
}
