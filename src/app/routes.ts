/**
 * Routing, in about forty lines and with no dependency.
 *
 * ## Why not a router library
 *
 * The whole need is "which section, and which record of it": one word and one
 * optional id in `location.hash`. No nesting, no loaders. A router library
 * would bring a matcher, a link component and an outlet tree to read two
 * segments; this file is small enough to delete the day that changes.
 *
 * ## Why the hash, and not the History API
 *
 * `history.pushState` produces paths like `/products`, and a browser asked to
 * *reload* that path requests `/products` from the server. A dev server or a
 * static host answers 404 unless it is configured to rewrite every unknown
 * path to `index.html`. The pilot is a local application whose deployment is
 * "open it and it works", and a routing choice that quietly depends on server
 * configuration is a routing choice that breaks the day it is opened from
 * somewhere else.
 *
 * The hash never reaches a server, so `#/products` reloads into the products
 * screen from any host, including `file://`. Routing remains independent of
 * the cloud boot and catalogue gateway.
 */

export const ROUTE_IDS = [
  'dashboard', 'analysis', 'purchases', 'inbound', 'inventory', 'reservations', 'outbound', 'products', 'suppliers', 'customers', 'customer-statuses', 'organization',
] as const

export type RouteId = (typeof ROUTE_IDS)[number]

export const DEFAULT_ROUTE: RouteId = 'dashboard'

/** A section, or one record of it: `#/analysis` and `#/analysis/<id>`. */
export function hrefFor(route: RouteId, recordId?: string): string {
  return recordId === undefined ? `#/${route}` : `#/${route}/${recordId}`
}

/** The empty form of a section: `#/purchases/new`. An address, so that any screen can lead to it. */
export function hrefForNew(route: RouteId): string {
  return `#/${route}/new`
}

const RECORD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export interface Location {
  readonly route: RouteId
  /** The record named by the address, when it is well formed. Whether it exists is the server's answer. */
  readonly recordId?: string
  /** The address asks for the section's empty form. */
  readonly creating?: boolean
}

/**
 * Reads the address. Anything unrecognised is the dashboard rather than an
 * error screen: a stale bookmark is not a fault worth reporting.
 */
export function locationFromHash(hash: string): Location {
  const [section = '', recordId] = hash.replace(/^#\/?/, '').split('/')
  if (!(ROUTE_IDS as readonly string[]).includes(section)) return { route: DEFAULT_ROUTE }
  if (recordId === 'new') return { route: section as RouteId, creating: true }
  return { route: section as RouteId, ...(recordId !== undefined && RECORD_ID.test(recordId) ? { recordId } : {}) }
}
