import { useEffect, useMemo, useState } from 'react'
import { locationFromHash, type Location } from './routes'

/**
 * The current location, kept in step with the address bar in both directions.
 *
 * `hashchange` covers the cases a click handler cannot: the back button, the
 * forward button, a pasted URL and a reload. Navigating by assigning the hash
 * rather than by setting state first means the URL is always the single
 * source of truth — there is no window in which the address bar and the
 * rendered screen disagree.
 */
export function useRoute(): Location {
  const [hash, setHash] = useState(() => (typeof window === 'undefined' ? '' : window.location.hash))

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHashChange)
    // The hash may have changed between the initial state and this effect.
    onHashChange()
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return useMemo(() => locationFromHash(hash), [hash])
}

/** Goes to a location. The address bar changes first and the screen follows it. */
export function navigateTo(href: string): void {
  window.location.hash = href
}
