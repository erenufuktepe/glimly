interface Closable {
  close(): Promise<unknown>
}

interface Stoppable {
  stop(): void
}

interface SignalTarget {
  once(signal: 'SIGTERM' | 'SIGINT', listener: (signal: NodeJS.Signals) => void): unknown
  exit(code: number): void
}

/** Closes the server, then stops each service's timers and watchers, even if the server failed to close. */
export function closeAll(app: Closable, services: Stoppable[]): () => Promise<void> {
  return async () => {
    try {
      await app.close()
    } finally {
      for (const service of services) service.stop()
    }
  }
}

/** Runs `stop` on the first SIGTERM or SIGINT, then exits: node is PID 1 in the container. */
export function stopOnSignals(stop: () => Promise<void>, target: SignalTarget = process): void {
  let stopping = false
  const onSignal = (signal: NodeJS.Signals) => {
    if (stopping) return
    stopping = true
    console.log(`glimly: ${signal}, shutting down`)
    stop().then(
      () => target.exit(0),
      (error: unknown) => {
        console.error('glimly: shutdown failed', error)
        target.exit(1)
      },
    )
  }
  target.once('SIGTERM', onSignal)
  target.once('SIGINT', onSignal)
}
