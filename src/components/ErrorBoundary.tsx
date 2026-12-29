import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  retryAfterMs?: number
  onRetry?: () => void
}

interface State {
  error: Error | null
}

// Nobody is there to press reload on a wall display, so a crash reloads the page by itself.
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }
  private timer: ReturnType<typeof setTimeout> | undefined

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('glimly crashed:', error, info)
    const retry = this.props.onRetry ?? (() => window.location.reload())
    this.timer = setTimeout(retry, this.props.retryAfterMs ?? 60_000)
  }

  componentWillUnmount() {
    clearTimeout(this.timer)
  }

  render() {
    if (this.state.error) {
      return (
        <main className="screen crashed">
          <p>Something went wrong. Reloading in a minute.</p>
          <pre>{this.state.error.message}</pre>
        </main>
      )
    }
    return this.props.children
  }
}
