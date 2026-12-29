import { describe, expect, it, vi } from 'vitest'
import { isStaleBuildError, reloadForStaleBuild } from './staleBuild'

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial }
  return {
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value
    },
  }
}

describe('isStaleBuildError', () => {
  it('matches the CSS preload failure a swapped release produces', () => {
    const error = new Error(
      'Unable to preload CSS for https://app.example.com/assets/DashboardPage-0GZTyhzc.css',
    )
    expect(isStaleBuildError(error)).toBe(true)
  })

  it('matches missing JS chunks', () => {
    expect(
      isStaleBuildError(new Error('Failed to fetch dynamically imported module: /assets/LoansPage-x.js')),
    ).toBe(true)
  })

  it('leaves ordinary render errors to the normal boundary', () => {
    expect(isStaleBuildError(new Error("Cannot read properties of undefined (reading 'map')"))).toBe(false)
    expect(isStaleBuildError(undefined)).toBe(false)
  })
})

describe('reloadForStaleBuild', () => {
  it('reloads when nothing was reloaded recently', () => {
    const location = { reload: vi.fn() }
    expect(reloadForStaleBuild(fakeStorage(), location)).toBe(true)
    expect(location.reload).toHaveBeenCalledOnce()
  })

  it('refuses a second reload inside the cooldown so a genuinely missing asset cannot loop', () => {
    const storage = fakeStorage()
    const location = { reload: vi.fn() }

    reloadForStaleBuild(storage, location)
    expect(reloadForStaleBuild(storage, location)).toBe(false)
    expect(location.reload).toHaveBeenCalledOnce()
  })

  it('still reloads when storage is unavailable', () => {
    const location = { reload: vi.fn() }
    const denied = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(reloadForStaleBuild(denied, location)).toBe(true)
  })
})
