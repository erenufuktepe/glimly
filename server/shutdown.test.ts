import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { closeAll, stopOnSignals } from './shutdown'

describe('closeAll', () => {
  it('closes the server, then stops every service', async () => {
    const order: string[] = []
    const app = { close: vi.fn(async () => void order.push('app')) }
    const services = ['config', 'calendars'].map((name) => ({ stop: () => void order.push(name) }))

    await closeAll(app, services)()

    expect(order).toEqual(['app', 'config', 'calendars'])
  })

  it('still stops the services when the server fails to close', async () => {
    const stop = vi.fn()
    const app = { close: () => Promise.reject(new Error('stuck')) }

    await expect(closeAll(app, [{ stop }])()).rejects.toThrow('stuck')
    expect(stop).toHaveBeenCalled()
  })
})

describe('stopOnSignals', () => {
  const target = () => Object.assign(new EventEmitter(), { exit: vi.fn() })

  it.each(['SIGTERM', 'SIGINT'] as const)('stops once on %s, then exits 0', async (signal) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const proc = target()
    const stop = vi.fn(() => Promise.resolve())
    stopOnSignals(stop, proc)

    proc.emit(signal)
    proc.emit('SIGTERM')
    await vi.waitFor(() => expect(proc.exit).toHaveBeenCalledWith(0))

    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('exits 1 when stopping fails', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const proc = target()
    stopOnSignals(() => Promise.reject(new Error('stuck')), proc)

    proc.emit('SIGTERM')
    await vi.waitFor(() => expect(proc.exit).toHaveBeenCalledWith(1))

    expect(error).toHaveBeenCalled()
  })
})
