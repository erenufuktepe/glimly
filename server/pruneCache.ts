import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Deletes the files in `dir` ending in `extension` (and their `.tmp` leftovers) that are not in `keep`, so a
 * removed calendar or feed leaves nothing behind. Other files are left alone; a missing `dir` is fine.
 */
export function pruneCache(dir: string, extension: string, keep: Iterable<string>): void {
  const kept = new Set(keep)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return
    throw error
  }
  for (const name of names) {
    const base = name.endsWith('.tmp') ? name.slice(0, -'.tmp'.length) : name
    if (!base.endsWith(extension) || kept.has(base)) continue
    rmSync(join(dir, name), { force: true })
  }
}
