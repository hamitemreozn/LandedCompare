/** Rows as the operational views return them, for screen tests. Values are plausible; the rules behind them are tested in PostgreSQL. */
import type { DocumentRow } from '../cloud/documents'
import { TEST_ORGANIZATION_ID as ORG } from './memoryCloud'

export const IDS = {
  product: '52000000-0000-4000-8000-000000000001', supplier: '51000000-0000-4000-8000-000000000001',
  customer: '57000000-0000-4000-8000-000000000001', otherCustomer: '57000000-0000-4000-8000-000000000002',
  order: '60000000-0000-4000-8000-000000000001', orderLine: '61000000-0000-4000-8000-000000000001',
  shipment: '62000000-0000-4000-8000-000000000001', shipmentLine: '63000000-0000-4000-8000-000000000001',
  reservation: '64000000-0000-4000-8000-000000000001', outbound: '65000000-0000-4000-8000-000000000001', outboundLine: '66000000-0000-4000-8000-000000000001',
} as const

const stamps = { organization_id: ORG, created_at: '2026-12-30T09:00:00.000Z', updated_at: '2026-12-30T09:00:00.000Z', created_by: 'u', updated_by: 'u', version: 1 }

export const stockRow = (values: Partial<DocumentRow> = {}): DocumentRow => ({
  id: IDS.product, organization_id: ORG, sku: 'ELD-M', name: 'Eldiven', stock_unit: 'PIECE', active: true, updated_at: stamps.updated_at,
  physical: '100', reserved: '30', available: '70', on_order: '500', in_transit: '300', in_customs: '0', arrived: '0', not_shipped: '200',
  movement_count: 1, last_movement_on: '2026-12-01', ...values,
})

export const movementRow = (sequence: number, values: Partial<DocumentRow> = {}): DocumentRow => ({
  id: `67000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`, organization_id: ORG, sequence, product_id: IDS.product, sku: 'ELD-M', product_name: 'Eldiven', unit: 'PIECE',
  type: 'OPENING_BALANCE', direction: 'IN', quantity: '100', occurred_on: '2026-12-01', recorded_at: stamps.created_at, reason: null, note: null, source_kind: 'OPENING',
  document_id: null, document_code: null, party_name: null, reversal_of_movement_id: null, reversed_by_movement_id: null, negative_confirmed: false, reserved_confirmed: false, balance_after: '100', ...values,
})

export const orderRow = (values: Partial<DocumentRow> = {}): DocumentRow => ({
  ...stamps, id: IDS.order, code: 'PO-2026-0001', supplier_id: IDS.supplier, supplier_name: 'Tedarikçi 1', currency: 'USD', status: 'ORDERED', order_date: '2026-12-01', expected_date: null,
  incoterm: null, payment_terms: null, reference: null, note: null, line_count: 1, total: '50', shipment_progress: 'PARTIAL', receipt_progress: 'NONE', analysis_ref: null,
  lines: [{
    id: IDS.orderLine, productId: IDS.product, sku: 'ELD-M', stockUnit: 'PIECE', description: 'Eldiven', orderedQuantity: '10', orderedUnit: 'BOX', unitsPerOrderedUnit: '100', unitPrice: '5',
    orderedStockQuantity: '1000', shippedStockQuantity: '400', receivedStockQuantity: '0', leftToShipStockQuantity: '600',
  }],
  ...values,
})

export const inboundRow = (values: Partial<DocumentRow> = {}): DocumentRow => ({
  ...stamps, id: IDS.shipment, code: 'SHP-2026-0001', supplier_id: IDS.supplier, supplier_name: 'Tedarikçi 1', status: 'ARRIVED', reference: null, carrier: null, tracking_ref: null, transport_mode: null,
  departure_date: null, eta: null, customs_cleared_on: null, actual_arrival_date: '2026-12-20', note: null, purchase_order_id: IDS.order, purchase_order_code: 'PO-2026-0001', line_count: 1, receipt_progress: 'NONE',
  lines: [{
    id: IDS.shipmentLine, purchaseOrderLineId: IDS.orderLine, purchaseOrderId: IDS.order, productId: IDS.product, sku: 'ELD-M', productName: 'Eldiven', stockUnit: 'PIECE',
    shippedQuantity: '4', shippedUnit: 'BOX', unitsPerShippedUnit: '100', shippedStockQuantity: '400', receivedStockQuantity: '0',
  }],
  receipts: [], ...values,
})

export const reservationRow = (values: Partial<DocumentRow> = {}): DocumentRow => ({
  ...stamps, id: IDS.reservation, product_id: IDS.product, sku: 'ELD-M', product_name: 'Eldiven', stock_unit: 'PIECE', customer_id: IDS.customer, customer_name: 'Hastane', quantity: '30', status: 'ACTIVE',
  reference: null, expected_dispatch_date: null, note: null, dispatched_quantity: '0', remaining_quantity: '30', fulfilment_state: 'OPEN', ...values,
})

export const outboundRow = (values: Partial<DocumentRow> = {}): DocumentRow => ({
  ...stamps, id: IDS.outbound, code: 'OUT-2026-0001', customer_id: IDS.customer, customer_name: 'Hastane', recipient_note: null, status: 'DRAFT', planned_dispatch_date: null, dispatched_on: null,
  delivered_date: null, dispatch_reversed_at: null, reference: null, carrier: null, note: null, line_count: 1,
  lines: [{ id: IDS.outboundLine, productId: IDS.product, sku: 'ELD-M', productName: 'Eldiven', stockUnit: 'PIECE', quantity: '30', reservationId: IDS.reservation, returnedQuantity: '0' }],
  ...values,
})
