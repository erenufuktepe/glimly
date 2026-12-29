import { createReadStream } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { VERSION } from './version'

export type Fetch = typeof fetch

const TIMEOUT_MS = 20_000
const USER_AGENT = `Glimly/${VERSION}`

/**
 * The text behind a calendar or feed link (`https`, `http`, `webcal` or `file`).
 * Links are secrets, so an error names only the status or reason and the host.
 * A body over `maxBytes` is given up on, without reading the rest.
 */
export async function fetchText(
  url: string,
  fetchImpl: Fetch = fetch,
  { maxBytes = Infinity }: { maxBytes?: number } = {},
): Promise<string> {
  const target = url.replace(/^webcal:/i, 'https:')
  if (!URL.canParse(target)) throw new Error('invalid URL')
  const { protocol, host } = new URL(target)

  if (protocol === 'file:') {
    let text: string | null
    try {
      text = await readUpTo(createReadStream(fileURLToPath(target)), maxBytes)
    } catch (error) {
      // eslint-disable-next-line preserve-caught-error -- the cause quotes the path
      throw new Error(`${(error as NodeJS.ErrnoException).code} file`)
    }
    if (text === null) throw new Error('too large file')
    return text
  }

  let response: Response
  let text: string | null = null
  try {
    response = await fetchImpl(target, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.ok) text = await readUpTo(response.body ?? [], maxBytes)
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- the cause can quote the link
    throw new Error(`${failure(error)} ${host}`)
  }
  if (text !== null) return text
  if (response.ok) throw new Error(`too large ${host}`)
  await response.body?.cancel()
  throw new Error(`${response.status} ${host}`)
}

/** The UTF-8 text of `chunks`, or null past `maxBytes`: leaving the loop cancels the stream. */
async function readUpTo(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  maxBytes: number,
): Promise<string | null> {
  const read: Uint8Array[] = []
  let size = 0
  for await (const chunk of chunks) {
    size += chunk.byteLength
    if (size > maxBytes) return null
    read.push(chunk)
  }
  return new TextDecoder().decode(Buffer.concat(read))
}

function failure(error: unknown): string {
  const { name, cause } = error as { name?: string; cause?: { code?: string } }
  if (name === 'TimeoutError' || name === 'AbortError') return 'timed out'
  return cause?.code ?? 'fetch failed'
}
