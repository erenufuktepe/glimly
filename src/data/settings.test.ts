import type { DisplaySettings } from '@shared/api'
import { jsonResponse, settingsBody } from '@/test/fixtures'
import { HttpError } from './http'
import { NoConfigError, SettingsClient } from './settings'

const clientFor = (response: Response) => new SettingsClient(() => Promise.resolve(response))

describe('SettingsClient', () => {
  it('reads the settings, never from the browser cache', async () => {
    const body: DisplaySettings = settingsBody()
    const fetcher = vi.fn(() => Promise.resolve(jsonResponse(body)))
    await expect(new SettingsClient(fetcher).settings()).resolves.toEqual(body)
    expect(fetcher).toHaveBeenCalledWith('/api/settings', { cache: 'no-store' })
  })

  it('carries the config error when the server has no valid config', async () => {
    const client = clientFor(jsonResponse({ configError: 'location: Required' }, 503))
    const error = await client.settings().catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(NoConfigError)
    expect((error as NoConfigError).configError).toBe('location: Required')
  })

  it.each([
    ['another failure', new Response('oops', { status: 500 })],
    ['a 503 that is not from the server', new Response('<html>', { status: 503 })],
  ])('rejects %s as a plain HTTP error', async (_name, response) => {
    const error = await clientFor(response)
      .settings()
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(HttpError)
    expect(error).not.toBeInstanceOf(NoConfigError)
  })

  it('rejects a body without a schedule', async () => {
    await expect(clientFor(jsonResponse({})).settings()).rejects.toThrow('settings: bad response')
  })

  it('tells the server which mode was drawn', async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    await new SettingsClient(fetcher).rendered('evening')
    expect(fetcher).toHaveBeenCalledWith('/api/rendered', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"mode":"evening"}',
    })
  })
})
