/**
 * Catches an error thrown while rendering, so one broken screen does not
 * become a blank page: without a boundary React unmounts the whole tree.
 *
 * `fallback` receives a `retry` that renders the children again. The error
 * itself goes to the console and never to the screen — a raw message means
 * nothing to the person reading it.
 */
import { Component, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  readonly fallback: (retry: () => void) => ReactNode
  readonly children: ReactNode
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override componentDidCatch(error: unknown): void {
    console.error('a screen failed to render', error)
  }

  private readonly retry = (): void => this.setState({ failed: false })

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback(this.retry) : this.props.children
  }
}
