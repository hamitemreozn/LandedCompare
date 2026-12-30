/**
 * What is waiting for someone, worked out from the documents themselves.
 *
 * Nothing here is stored: a task exists while the record it points at is in
 * the state that needs a hand, and is gone when the work is done.
 */
import { hrefFor, type RouteId } from '../../app/routes'
import type { InboundShipmentSummary, OutboundShipmentSummary, PurchaseOrderSummary, Reservation, StockPosition } from '../../cloud'

export type TaskKind = 'short' | 'receive' | 'lateShipment' | 'lateOrder' | 'dispatch' | 'dispatchDated' | 'reservation' | 'order'

export interface HomeTask {
  readonly key: string
  readonly kind: TaskKind
  /** The stop on the way of the goods this work belongs to. */
  readonly stop: RouteId
  readonly href: string
  readonly urgent: boolean
  /** The day it was due, or since when it has waited. Orders tasks of the same urgency. */
  readonly since: string
  readonly party?: string
  readonly code?: string
  readonly name?: string
  readonly date?: string
  /** Exact decimal text, never negative. */
  readonly amount?: string
  readonly unit?: string
}

export interface HomeRecords {
  readonly stock: readonly StockPosition[]
  readonly orders: readonly PurchaseOrderSummary[]
  readonly inbound: readonly InboundShipmentSummary[]
  readonly outbound: readonly OutboundShipmentSummary[]
  readonly reservations: readonly Reservation[]
}

export function homeTasks(records: HomeRecords, today: string): readonly HomeTask[] {
  const past = (date: string | undefined): date is string => date !== undefined && date < today
  const tasks: HomeTask[] = []

  for (const row of records.stock) {
    if (row.available.startsWith('-')) {
      tasks.push({ key: `short-${row.id}`, kind: 'short', stop: 'inventory', href: hrefFor('inventory', row.id), urgent: true, since: '', name: row.name, amount: row.available.slice(1), unit: row.stockUnit })
    }
  }
  for (const row of records.inbound) {
    const href = hrefFor('inbound', row.id)
    if (row.status === 'ARRIVED' && row.receiptProgress !== 'FULL') {
      tasks.push({ key: `receive-${row.id}`, kind: 'receive', stop: 'inbound', href, urgent: false, since: row.actualArrivalDate ?? row.createdAt, code: row.code, party: row.supplierName })
    } else if ((row.status === 'PLANNED' || row.status === 'IN_TRANSIT' || row.status === 'IN_CUSTOMS') && past(row.eta)) {
      tasks.push({ key: `late-${row.id}`, kind: 'lateShipment', stop: 'inbound', href, urgent: true, since: row.eta, code: row.code, party: row.supplierName, date: row.eta })
    }
  }
  for (const row of records.outbound) {
    if (row.status !== 'DRAFT') continue
    tasks.push({
      key: `dispatch-${row.id}`, kind: row.plannedDispatchDate === undefined ? 'dispatch' : 'dispatchDated', stop: 'outbound', href: hrefFor('outbound', row.id),
      urgent: past(row.plannedDispatchDate), since: row.plannedDispatchDate ?? row.createdAt, code: row.code, party: row.customerName ?? row.recipientNote, date: row.plannedDispatchDate,
    })
  }
  for (const row of records.reservations) {
    if (row.status === 'ACTIVE' && row.remainingQuantity !== '0' && past(row.expectedDispatchDate)) {
      tasks.push({ key: `reservation-${row.id}`, kind: 'reservation', stop: 'outbound', href: hrefFor('reservations'), urgent: true, since: row.expectedDispatchDate, party: row.customerName, name: row.productName, date: row.expectedDispatchDate })
    }
  }
  for (const row of records.orders) {
    if (row.status === 'DRAFT') {
      tasks.push({ key: `order-${row.id}`, kind: 'order', stop: 'purchases', href: hrefFor('purchases', row.id), urgent: false, since: row.createdAt, party: row.supplierName })
    } else if (row.status === 'ORDERED' && row.shipmentProgress === 'NONE' && past(row.expectedDate)) {
      // Once some of it is on the way, the shipment itself says when it is late.
      tasks.push({ key: `late-order-${row.id}`, kind: 'lateOrder', stop: 'purchases', href: hrefFor('purchases', row.id), urgent: true, since: row.expectedDate, code: row.code, party: row.supplierName, date: row.expectedDate })
    }
  }
  return tasks.sort((left, right) => Number(right.urgent) - Number(left.urgent) || left.since.localeCompare(right.since) || left.key.localeCompare(right.key))
}
