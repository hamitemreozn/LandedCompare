import { useMemo, useSyncExternalStore } from 'react'
import { locationFromHash, type Location } from './routes'

const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('hashchange', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('hashchange', listener)
  }
}

/**
 * The current location, kept in step with the address bar in both directions.
 *
 * The address is the single source of truth: `hashchange` covers the back
 * button, a pasted URL and a plain link, and `navigateTo` changes the address
 * and tells the screen in the same breath, so the two never disagree.
 */
export function useRoute(): Location {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return useMemo(() => locationFromHash(hash), [hash])
}

/** Goes to a location. The address bar changes first and the screen follows it. */
export function navigateTo(href: string): void {
  window.location.hash = href
  for (const listener of listeners) listener()
}

/** Set by a form with unsaved changes: asked before a command leaves the page. */
let blocker: ((href: string) => void) | undefined

export function blockNavigation(ask: (href: string) => void): () => void {
  blocker = ask
  return () => { if (blocker === ask) blocker = undefined }
}

/** What clicking a link would do, for controls that are not links. */
export function followLink(href: string): void {
  if (blocker === undefined) navigateTo(href)
  else blocker(href)
}
