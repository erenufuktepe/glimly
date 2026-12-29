import type { VersionInfo } from '@shared/api'

const ENTRY_SCRIPT = /<script[^>]+type="module"[^>]+src="([^"]+)"/

export function entryScriptOf(html: string): string | null {
  return ENTRY_SCRIPT.exec(html)?.[1] ?? null
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

/**
 * A kiosk never gets reloaded by hand, so it checks whether a deploy has swapped
 * the app under it. The entry script name is content-hashed, so a different name
 * means a new frontend; the server's boot id changes on every restart, so a
 * server-only release (or a rollback) reloads too, and the fresh page sends the
 * render ping the updater waits for.
 */
export class ReleaseWatcher {
  /** The first boot id the server answered with; unset until one arrives. */
  private seenBootId: string | null = null

  constructor(
    private readonly loadedEntry: string | null,
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
  ) {}

  static fromDocument(doc: Document = document): ReleaseWatcher {
    const script = doc.querySelector<HTMLScriptElement>('script[type="module"][src]')
    return new ReleaseWatcher(script?.getAttribute('src') ?? null)
  }

  async hasNewRelease(): Promise<boolean> {
    const [entryChanged, restarted] = await Promise.all([this.entryChanged(), this.serverRestarted()])
    return entryChanged || restarted
  }

  private async entryChanged(): Promise<boolean> {
    if (!this.loadedEntry) return false
    try {
      const response = await this.fetcher('/index.html', { cache: 'no-store' })
      if (!response.ok) return false
      const served = entryScriptOf(await response.text())
      return served !== null && served !== this.loadedEntry
    } catch {
      return false
    }
  }

  private async serverRestarted(): Promise<boolean> {
    try {
      const response = await this.fetcher('/api/version', { cache: 'no-store' })
      if (!response.ok) return false
      const { bootId } = (await response.json()) as Partial<VersionInfo>
      if (typeof bootId !== 'string' || bootId === '') return false
      if (this.seenBootId === null) {
        this.seenBootId = bootId
        return false
      }
      return bootId !== this.seenBootId
    } catch {
      return false
    }
  }

  start(intervalMs: number, onNewRelease: () => void): () => void {
    // Learn the boot id now, so a restart before the first tick still counts.
    void this.serverRestarted()
    const timer = setInterval(() => {
      void this.hasNewRelease().then((changed) => {
        if (changed) onNewRelease()
      })
    }, intervalMs)
    return () => clearInterval(timer)
  }
}
