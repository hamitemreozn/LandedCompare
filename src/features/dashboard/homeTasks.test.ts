import { describe, expect, it } from 'vitest'
import type { InboundShipmentSummary, OutboundShipmentSummary, ProjectSummary, PurchaseOrderSummary, Reservation, StockPosition } from '../../cloud'
import { homeTasks, type HomeRecords } from './homeTasks'

const TODAY = '2027-01-10'
const nothing: HomeRecords = { projects: [], stock: [], orders: [], inbound: [], outbound: [], reservations: [] }
const order = (values: Partial<PurchaseOrderSummary>) => ({ id: 'o', status: 'ORDERED', shipmentProgress: 'NONE', receiptProgress: 'NONE', supplierName: 'Acme', createdAt: '2027-01-01T08:00:00Z', ...values }) as PurchaseOrderSummary
const inbound = (values: Partial<InboundShipmentSummary>) => ({ id: 'i', code: 'SHP-1', status: 'IN_TRANSIT', receiptProgress: 'NONE', supplierName: 'Acme', createdAt: '2027-01-01T08:00:00Z', ...values }) as InboundShipmentSummary
const outbound = (values: Partial<OutboundShipmentSummary>) => ({ id: 'u', code: 'OUT-1', status: 'DRAFT', customerName: 'Hospital', createdAt: '2027-01-01T08:00:00Z', ...values }) as OutboundShipmentSummary
const reservation = (values: Partial<Reservation>) => ({ id: 'r', status: 'ACTIVE', remainingQuantity: '5', customerName: 'Hospital', productName: 'Glove', ...values }) as Reservation
const project = (values: Partial<ProjectSummary>) => ({ id: 'p', name: 'Gloves', active: true, requirementCount: 2, quoteCount: 0, updatedAt: '2027-01-01T08:00:00Z', ...values }) as ProjectSummary
const stock = (values: Partial<StockPosition>) => ({ id: 's', name: 'Glove', available: '5', stockUnit: 'PIECE', ...values }) as StockPosition

const kinds = (records: Partial<HomeRecords>) => homeTasks({ ...nothing, ...records }, TODAY).map((task) => task.kind)

describe('what is waiting on the home screen', () => {
  it('is nothing when nothing needs a hand', () => {
    expect(kinds({
      stock: [stock({ available: '0' })],
      orders: [order({ expectedDate: '2027-01-11' }), order({ status: 'CLOSED', expectedDate: '2026-01-01' })],
      inbound: [inbound({ eta: TODAY }), inbound({ eta: undefined }), inbound({ status: 'CLOSED', receiptProgress: 'FULL' }), inbound({ status: 'CANCELLED', eta: '2026-01-01' })],
      outbound: [outbound({ status: 'DELIVERED' })],
      reservations: [reservation({ expectedDispatchDate: TODAY }), reservation({ expectedDispatchDate: '2026-12-01', remainingQuantity: '0' }), reservation({ status: 'CANCELLED', expectedDispatchDate: '2026-12-01' })],
    })).toEqual([])
  })

  it('names the shortage without a minus sign', () => {
    expect(homeTasks({ ...nothing, stock: [stock({ available: '-1000.5' })] }, TODAY)).toMatchObject([{ kind: 'short', amount: '1000.5', urgent: true, stop: 'inventory', href: '#/inventory/s' }])
  })

  it('asks for goods at the door to be received, until all of them are', () => {
    expect(kinds({ inbound: [inbound({ status: 'ARRIVED' })] })).toEqual(['receive'])
    expect(kinds({ inbound: [inbound({ status: 'ARRIVED', receiptProgress: 'PARTIAL' })] })).toEqual(['receive'])
  })

  it('calls a shipment late from the day after it was expected', () => {
    for (const status of ['PLANNED', 'IN_TRANSIT', 'IN_CUSTOMS'] as const) expect(kinds({ inbound: [inbound({ status, eta: '2027-01-09' })] })).toEqual(['lateShipment'])
  })

  it('blames a late delivery on the shipment once there is one, not on the order as well', () => {
    expect(kinds({ orders: [order({ expectedDate: '2027-01-09' })] })).toEqual(['lateOrder'])
    expect(kinds({ orders: [order({ expectedDate: '2027-01-09', shipmentProgress: 'PARTIAL' })] })).toEqual([])
  })

  it('reminds of drafts nobody has placed, and of reservations past their day', () => {
    expect(kinds({ orders: [order({ status: 'DRAFT' })] })).toEqual(['order'])
    expect(kinds({ reservations: [reservation({ expectedDispatchDate: '2027-01-09' })] })).toEqual(['reservation'])
  })

  it('follows a project until an order is written from it or it is given up', () => {
    expect(kinds({ projects: [project({ requirementCount: 0 })] })).toEqual(['projectEmpty'])
    expect(kinds({ projects: [project({ quoteCount: 1 })] })).toEqual(['quote'])
    expect(kinds({ projects: [project({ quoteCount: 2 })] })).toEqual(['decide'])
    expect(kinds({ projects: [project({ quoteCount: 2, active: false })] })).toEqual([])
    const from = { analysisRef: { projectId: 'p' } } as Partial<PurchaseOrderSummary>
    expect(kinds({ projects: [project({ quoteCount: 2 })], orders: [order(from)] })).toEqual([])
    expect(kinds({ projects: [project({ quoteCount: 2 })], orders: [order({ ...from, status: 'CANCELLED' })] })).toEqual(['decide'])
  })

  it('lists what only has to be closed, after everything that waits for goods', () => {
    const tasks = homeTasks({
      ...nothing,
      orders: [order({ status: 'ORDERED', shipmentProgress: 'FULL', receiptProgress: 'FULL', expectedDate: '2026-12-01' }), order({ id: 'draft', status: 'DRAFT', createdAt: '2027-01-09T08:00:00Z' })],
      inbound: [inbound({ status: 'ARRIVED', receiptProgress: 'FULL' })],
      outbound: [outbound({ status: 'DISPATCHED', dispatchedOn: '2026-12-30' })],
    }, TODAY)
    expect(tasks.map((task) => task.kind)).toEqual(['order', 'deliver', 'finishOrder', 'finishShipment'])
    expect(tasks.every((task) => !task.urgent)).toBe(true)
  })

  it('puts what is overdue first, and the longest waiting before the rest', () => {
    const tasks = homeTasks({
      ...nothing,
      orders: [order({ id: 'draft', status: 'DRAFT', createdAt: '2026-11-01T08:00:00Z' })],
      outbound: [outbound({ id: 'later', plannedDispatchDate: '2027-01-20' }), outbound({ id: 'overdue', plannedDispatchDate: '2027-01-05' })],
      inbound: [inbound({ id: 'older', eta: '2027-01-02' })],
      stock: [stock({ available: '-1' })],
    }, TODAY)
    expect(tasks.map((task) => task.key)).toEqual(['short-s', 'late-older', 'dispatch-overdue', 'order-draft', 'dispatch-later'])
  })
})
