import type { ConfigStore } from '../config/ConfigStore'
import { savedSize } from './PhotoLibrary'

const DEFAULT_MODE = '2560x1440'

/**
 * The screen size to make photos for. With no valid config it is the one the cache was made for: guessing
 * another would throw the cache away.
 */
export function displayMode(config: Pick<ConfigStore, 'current'>, cacheDir: string): string {
  try {
    return config.current().display.mode
  } catch {
    return savedSize(cacheDir) ?? DEFAULT_MODE
  }
}
