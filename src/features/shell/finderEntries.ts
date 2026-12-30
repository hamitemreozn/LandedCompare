/** What the search can find: every screen, everything that can be created, and every record. */
import type { LucideIcon } from 'lucide-react'
import { hrefFor, hrefForNew, type RouteId } from '../../app/routes'
import type { DataGateway } from '../../cloud'
import { Icons } from '../../ui/icons'

export type FinderGroup = 'create' | 'pages' | 'records'

export interface FinderEntry {
  readonly key: string
  readonly group: FinderGroup
  readonly icon: LucideIcon
  /** Shown as it is for a record, and through the translations for a screen or a command. */
  readonly label?: string
  readonly labelKey?: string
  /** The kind of record, as a translation key. */
  readonly kindKey?: string
  readonly detail?: string
  readonly href: string
  readonly search: readonly (string | undefined)[]
}

const CREATE: readonly { readonly route: RouteId; readonly labelKey: string; readonly icon: LucideIcon }[] = [
  { route: 'analysis', labelKey: 'analysis.newProject', icon: Icons.quotes },
  { route: 'purchases', labelKey: 'operations.order.new', icon: Icons.purchasing },
  { route: 'inbound', labelKey: 'operations.inbound.new', icon: Icons.inbound },
  { route: 'outbound', labelKey: 'operations.outbound.new', icon: Icons.outbound },
  { route: 'reservations', labelKey: 'operations.reservation.new', icon: Icons.reservations },
  { route: 'inventory', labelKey: 'operations.stock.entry.title', icon: Icons.inventory },
  { route: 'products', labelKey: 'product.newProduct', icon: Icons.products },
  { route: 'suppliers', labelKey: 'supplier.newSupplier', icon: Icons.suppliers },
  { route: 'customers', labelKey: 'customer.newCustomer', icon: Icons.customers },
]

export const CREATE_ENTRIES: readonly FinderEntry[] = CREATE.map(({ route, labelKey, icon }) => ({
  key: `new-${route}`, group: 'create', icon, labelKey, kindKey: undefined, href: hrefForNew(route), search: [],
}))

/** Reads the records once per opening. A list that fails is left out and reported, and the others still work. */
export async function loadRecordEntries(gateway: DataGateway, organizationId: string): Promise<{ readonly entries: readonly FinderEntry[]; readonly incomplete: boolean }> {
  const record = (route: RouteId, id: string, icon: LucideIcon, kindKey: string, label: string, detail?: string, ...more: readonly (string | undefined)[]): FinderEntry =>
    ({ key: `${kindKey}-${id}`, group: 'records', icon, label, kindKey, detail, href: hrefFor(route, id), search: [label, detail, ...more] })
  const lists = await Promise.allSettled([
    gateway.operations.listPurchaseOrders(organizationId).then((rows) => rows.map((row) => row.code === undefined
      ? record('purchases', row.id, Icons.purchasing, 'guide.finder.kinds.orderDraft', row.supplierName, undefined, row.reference)
      : record('purchases', row.id, Icons.purchasing, 'operations.order.one', row.code, row.supplierName, row.reference))),
    gateway.operations.listInboundShipments(organizationId).then((rows) => rows.map((row) => record('inbound', row.id, Icons.inbound, 'operations.inbound.one', row.code, row.supplierName, row.trackingRef, row.reference))),
    gateway.operations.listOutboundShipments(organizationId).then((rows) => rows.map((row) => record('outbound', row.id, Icons.outbound, 'operations.outbound.one', row.code, row.customerName ?? row.recipientNote, row.reference))),
    gateway.projects.list(organizationId).then((rows) => rows.map((row) => record('analysis', row.id, Icons.quotes, 'analysis.one', row.name, undefined, row.note))),
    gateway.catalog.listProducts(organizationId).then((rows) => rows.map((row) => record('inventory', row.id, Icons.products, 'product.one', row.name, row.sku, row.manufacturer, row.manufacturerRef))),
    gateway.catalog.listCustomers(organizationId).then((rows) => rows.map((row) => record('customers', row.id, Icons.customers, 'customer.one', row.displayName))),
    gateway.catalog.listSuppliers(organizationId).then((rows) => rows.map((row) => record('suppliers', row.id, Icons.suppliers, 'supplier.supplier', row.displayName))),
  ])
  return {
    entries: lists.flatMap((list) => (list.status === 'fulfilled' ? list.value : [])),
    incomplete: lists.some((list) => list.status === 'rejected'),
  }
}
