/**
 * What is waiting for someone, worked out from the documents themselves.
 *
 * Nothing here is stored: a task exists while the record it points at is in
 * the state that needs a hand, and is gone when the work is done. The rule is
 * that a document whose own page names a next step for us is listed here too.
 */
import { hrefFor, type RouteId } from '../../app/routes'
import type { InboundShipmentSummary, OutboundShipmentSummary, ProjectSummary, PurchaseOrderSummary, Reservation, StockPosition } from '../../cloud'

export type TaskKind = 'short' | 'receive' | 'lateShipment' | 'lateOrder' | 'dispatch' | 'dispatchDated' | 'reservation' | 'order'
  | 'projectEmpty' | 'quote' | 'decide' | 'deliver' | 'finishShipment' | 'finishOrder'

/** Closing what has already happened. Worth doing, but never ahead of goods that wait. */
const TIDY: readonly TaskKind[] = ['deliver', 'finishShipment', 'finishOrder']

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
  readonly count?: number
}

export interface HomeRecords {
  readonly projects: readonly ProjectSummary[]
  readonly stock: readonly StockPosition[]
  readonly orders: readonly PurchaseOrderSummary[]
  readonly inbound: readonly InboundShipmentSummary[]
  readonly outbound: readonly OutboundShipmentSummary[]
  readonly reservations: readonly Reservation[]
}

export function homeTasks(records: HomeRecords, today: string): readonly HomeTask[] {
  const past = (date: string | undefined): date is string => date !== undefined && date < today
  const tasks: HomeTask[] = []

  const ordered = new Set(records.orders.filter((order) => order.status !== 'CANCELLED').map((order) => order.analysisRef?.projectId))
  for (const row of records.projects) {
    // An order written from the comparison is the decision; an inactive project was given up.
    if (!row.active || ordered.has(row.id)) continue
    const kind = row.requirementCount === 0 ? 'projectEmpty' : row.quoteCount < 2 ? 'quote' : 'decide'
    tasks.push({ key: `project-${row.id}`, kind, stop: 'analysis', href: hrefFor('analysis', row.id), urgent: false, since: row.updatedAt, name: row.name, count: row.quoteCount })
  }
  for (const row of records.stock) {
    if (row.available.startsWith('-')) {
      tasks.push({ key: `short-${row.id}`, kind: 'short', stop: 'inventory', href: hrefFor('inventory', row.id), urgent: true, since: '', name: row.name, amount: row.available.slice(1), unit: row.stockUnit })
    }
  }
  for (const row of records.inbound) {
    const href = hrefFor('inbound', row.id)
    if (row.status === 'ARRIVED') {
      const kind = row.receiptProgress === 'FULL' ? 'finishShipment' : 'receive'
      tasks.push({ key: `${kind}-${row.id}`, kind, stop: 'inbound', href, urgent: false, since: row.actualArrivalDate ?? row.createdAt, code: row.code, party: row.supplierName })
    } else if ((row.status === 'PLANNED' || row.status === 'IN_TRANSIT' || row.status === 'IN_CUSTOMS') && past(row.eta)) {
      tasks.push({ key: `late-${row.id}`, kind: 'lateShipment', stop: 'inbound', href, urgent: true, since: row.eta, code: row.code, party: row.supplierName, date: row.eta })
    }
  }
  for (const row of records.outbound) {
    if (row.status === 'DISPATCHED') {
      tasks.push({ key: `deliver-${row.id}`, kind: 'deliver', stop: 'outbound', href: hrefFor('outbound', row.id), urgent: false, since: row.dispatchedOn ?? row.createdAt, code: row.code, party: row.customerName ?? row.recipientNote, date: row.dispatchedOn })
    }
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
    } else if (row.status === 'ORDERED' && row.receiptProgress === 'FULL') {
      tasks.push({ key: `finish-order-${row.id}`, kind: 'finishOrder', stop: 'purchases', href: hrefFor('purchases', row.id), urgent: false, since: row.createdAt, code: row.code, party: row.supplierName })
    } else if (row.status === 'ORDERED' && row.shipmentProgress === 'NONE' && past(row.expectedDate)) {
      // Once some of it is on the way, the shipment itself says when it is late.
      tasks.push({ key: `late-order-${row.id}`, kind: 'lateOrder', stop: 'purchases', href: hrefFor('purchases', row.id), urgent: true, since: row.expectedDate, code: row.code, party: row.supplierName, date: row.expectedDate })
    }
  }
  const tidy = (task: HomeTask) => Number(TIDY.includes(task.kind))
  return tasks.sort((left, right) => Number(right.urgent) - Number(left.urgent) || tidy(left) - tidy(right) || left.since.localeCompare(right.since) || left.key.localeCompare(right.key))
}
