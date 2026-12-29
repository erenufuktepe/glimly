/**
 * Recovery for a tab that outlived a deploy.
 *
 * An update replaces the built files, and every hashed file from the previous build
 * is gone. A tab that loaded index.html before the update still holds the old chunk
 * names, and the first lazy route it opens afterwards asks for a file that now 404s,
 * surfacing as "Unable to preload CSS for /assets/<name>-<oldhash>.css".
 *
 * Nothing inside the running document can recover from that: React.lazy caches
 * the rejected promise, so remounting the route replays the identical failure
 * forever. Only a full reload, which fetches the new no-cache index.html, fixes
 * it.
 */

const RELOAD_KEY = 'glimly:stale-build-reload'
const RELOAD_COOLDOWN_MS = 10_000

// Vite's preload helper and the browsers' own dynamic-import failures each word
// this differently; the CSS variant is the common one, since every route has a
// CSS chunk that loads before its JS.
const STALE_PATTERNS = [
  /unable to preload css/i,
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
]

interface ReloadableLocation {
  reload: () => void
}

type MinimalStorage = Pick<Storage, 'getItem' | 'setItem'>

export function isStaleBuildError(error: unknown): boolean {
  const message = typeof error === 'string' ? error : (error as Error | undefined)?.message
  if (!message) return false
  return STALE_PATTERNS.some((pattern) => pattern.test(message))
}

/**
 * Reloads once, then gives up. A missing asset is usually a deploy, but it can
 * also be an expired auth-proxy session bouncing /assets/ to a login page or
 * a half-written release — and reloading into either of those spins the tab.
 * After the cooldown the caller lets the ErrorBoundary render instead.
 *
 * Returns whether a reload was actually triggered.
 */
export function reloadForStaleBuild(
  storage: MinimalStorage | undefined = globalThis.sessionStorage,
  location: ReloadableLocation = globalThis.location,
): boolean {
  const now = Date.now()
  let last = 0
  try {
    last = Number(storage?.getItem(RELOAD_KEY)) || 0
  } catch {
    // Storage can throw outright when cookies are blocked; treat as no history.
  }

  if (now - last < RELOAD_COOLDOWN_MS) return false

  try {
    storage?.setItem(RELOAD_KEY, String(now))
  } catch {
    // Best effort: without the marker we'd allow one extra reload, not a loop.
  }

  location.reload()
  return true
}
