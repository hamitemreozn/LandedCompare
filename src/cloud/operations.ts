/**
 * Purchasing, inbound, stock and outbound documents (Phases 16–20).
 *
 * Every quantity and amount is exact decimal text. Names ending in
 * `StockQuantity` are in the product's stock unit and derived by the server.
 * Nothing here computes stock: the server is the only place that does.
 */
import { documentFromRow, type DocumentClient } from './documents'
import type { ConfirmableRefusal } from './errors'
import type { CloudRecord } from './gateway'

/** A document as listed: the catalogue record's stamps, without an active flag. */
export type DocumentStamps = Omit<CloudRecord, 'active'>
export type Progress = 'NONE' | 'PARTIAL' | 'FULL'
/** The risks the user was shown and accepted. Accepting one never accepts another. */
export type Confirmed = readonly ConfirmableRefusal[]

/* ── Stock ─────────────────────────────────────────────────────────────── */

/** One product's position. The incoming figures and `notShipped` break `onOrder` down; they are never added to it. */
export interface StockPosition {
  readonly id: string
  readonly sku: string
  readonly name: string
  readonly stockUnit: string
  readonly active: boolean
  readonly updatedAt: string
  readonly physical: string
  readonly reserved: string
  readonly available: string
  readonly onOrder: string
  readonly inTransit: string
  readonly inCustoms: string
  readonly arrived: string
  readonly notShipped: string
  readonly movementCount: number
  readonly lastMovementOn?: string
}

export const MOVEMENT_TYPES = [
  'OPENING_BALANCE', 'PURCHASE_RECEIPT', 'CUSTOMER_DISPATCH', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'POSITIVE_ADJUSTMENT', 'NEGATIVE_ADJUSTMENT',
] as const
export type MovementType = (typeof MOVEMENT_TYPES)[number]
export const MANUAL_MOVEMENT_TYPES = ['OPENING_BALANCE', 'POSITIVE_ADJUSTMENT', 'NEGATIVE_ADJUSTMENT', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN'] as const
export type ManualMovementType = (typeof MANUAL_MOVEMENT_TYPES)[number]
/** `STOCK_COUNT` exists too, but only a stock count writes it. */
export const ADJUSTMENT_REASONS = ['DAMAGE', 'LOSS', 'CORRECTION', 'OTHER'] as const
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number] | 'STOCK_COUNT'

export interface StockMovement {
  readonly id: string
  readonly sequence: number
  readonly productId: string
  readonly sku: string
  readonly productName: string
  readonly type: MovementType
  readonly direction: 'IN' | 'OUT'
  readonly quantity: string
  readonly unit: string
  readonly occurredOn: string
  readonly recordedAt: string
  readonly postedBy?: string
  readonly sourceKind: 'WAREHOUSE_RECEIPT' | 'OUTBOUND_SHIPMENT' | 'MANUAL' | 'OPENING'
  readonly reason?: AdjustmentReason
  readonly reversalOfMovementId?: string
  readonly reversedByMovementId?: string
  readonly negativeConfirmed: boolean
  readonly reservedConfirmed: boolean
  readonly note?: string
  readonly balanceAfter: string
  /** The shipment behind it: inbound for a receipt, outbound for a dispatch or a linked return. */
  readonly documentId?: string
  readonly documentCode?: string
  readonly partyName?: string
}

export interface ManualMovementInput {
  readonly id: string
  readonly productId: string
  readonly type: ManualMovementType
  readonly quantity: string
  readonly occurredOn: string
  readonly reason?: AdjustmentReason
  /** For a customer return: the dispatched line it comes back from. */
  readonly outboundShipmentLineId?: string
  readonly note?: string
  readonly confirmed?: Confirmed
}

/* ── Purchase orders ───────────────────────────────────────────────────── */

export type PurchaseOrderStatus = 'DRAFT' | 'ORDERED' | 'CLOSED' | 'CANCELLED'

/** What the engine said on the day of the decision. Evidence: never recomputed. */
export interface AnalysisReference {
  readonly projectId: string
  readonly projectName: string
  readonly quoteId?: string
  readonly baseCurrency: string
  readonly exchangeRates?: readonly { readonly fromCurrency: string; readonly rate: string }[]
  readonly settledLandedTotal: string
  readonly comparedSupplierCount?: number
  readonly decidedAt?: string
  readonly engineNote?: string
}

export interface PurchaseOrderLineInput {
  readonly id: string
  readonly productId: string
  readonly description: string
  readonly orderedQuantity: string
  readonly orderedUnit: string
  readonly unitsPerOrderedUnit?: string
  readonly unitPrice: string
  readonly sourceQuoteItemId?: string
  readonly sourceRequirementId?: string
  readonly note?: string
}

export interface PurchaseOrderLine extends PurchaseOrderLineInput {
  readonly sku: string
  readonly stockUnit: string
  readonly orderedStockQuantity: string
  readonly shippedStockQuantity: string
  readonly receivedStockQuantity: string
  /** What still needs a shipment. A finished shipment counts for what it brought, not for what it was meant to bring. */
  readonly leftToShipStockQuantity: string
}

export interface PurchaseOrderFields {
  readonly supplierId: string
  readonly currency: string
  readonly expectedDate?: string
  readonly incoterm?: string
  readonly paymentTerms?: string
  readonly reference?: string
  readonly note?: string
}

export interface PurchaseOrderSummary extends DocumentStamps, PurchaseOrderFields {
  readonly code?: string
  readonly supplierName: string
  readonly status: PurchaseOrderStatus
  readonly orderDate?: string
  readonly lineCount: number
  readonly total: string
  readonly shipmentProgress: Progress
  readonly receiptProgress: Progress
  readonly analysisRef?: AnalysisReference
}

export interface PurchaseOrderDocument extends PurchaseOrderSummary {
  readonly lines: readonly PurchaseOrderLine[]
}

/* ── Inbound shipments and receipts ────────────────────────────────────── */

export const INBOUND_STATUSES = ['PLANNED', 'IN_TRANSIT', 'IN_CUSTOMS', 'ARRIVED', 'CLOSED', 'CANCELLED'] as const
export type InboundStatus = (typeof INBOUND_STATUSES)[number]
export const TRANSPORT_MODES = ['SEA', 'AIR', 'ROAD', 'COURIER', 'OTHER'] as const
export type TransportMode = (typeof TRANSPORT_MODES)[number]
export const DISCREPANCY_REASONS = ['SHORTAGE', 'DAMAGE', 'OVER_DELIVERY', 'OTHER'] as const
export type DiscrepancyReason = (typeof DISCREPANCY_REASONS)[number]

export interface InboundLineInput {
  readonly id: string
  readonly purchaseOrderLineId: string
  readonly shippedQuantity: string
  readonly shippedUnit: string
  readonly unitsPerShippedUnit?: string
  readonly note?: string
}

export interface InboundLine extends InboundLineInput {
  readonly productId: string
  readonly sku: string
  readonly productName: string
  readonly stockUnit: string
  readonly shippedStockQuantity: string
  readonly receivedStockQuantity: string
}

export interface InboundTracking {
  readonly reference?: string
  readonly carrier?: string
  readonly trackingRef?: string
  readonly transportMode?: TransportMode
  readonly departureDate?: string
  readonly eta?: string
  readonly customsClearedOn?: string
  readonly actualArrivalDate?: string
  readonly note?: string
}

export interface ReceiptLineInput {
  readonly id: string
  readonly inboundShipmentLineId: string
  readonly receivedQuantity: string
  readonly receivedUnit: string
  readonly unitsPerReceivedUnit?: string
  readonly discrepancyReason?: DiscrepancyReason
  readonly note?: string
}

export interface WarehouseReceipt {
  readonly id: string
  readonly code: string
  readonly receiptDate: string
  readonly reversesReceiptId?: string
  readonly reversedByReceiptId?: string
  readonly note?: string
  readonly lines: readonly ReceiptLineInput[]
}

export interface InboundShipmentSummary extends DocumentStamps, InboundTracking {
  readonly code: string
  readonly supplierId: string
  readonly supplierName: string
  readonly status: InboundStatus
  readonly purchaseOrderId?: string
  readonly purchaseOrderCode?: string
  readonly lineCount: number
  readonly receiptProgress: Progress
}

export interface InboundShipmentDocument extends InboundShipmentSummary {
  readonly lines: readonly InboundLine[]
  readonly receipts: readonly WarehouseReceipt[]
}

/* ── Reservations and outbound shipments ───────────────────────────────── */

export type ReservationStatus = 'ACTIVE' | 'CLOSED' | 'CANCELLED'

export interface Reservation extends DocumentStamps {
  readonly productId: string
  readonly sku: string
  readonly productName: string
  readonly stockUnit: string
  readonly customerId: string
  readonly customerName: string
  readonly quantity: string
  readonly status: ReservationStatus
  readonly reference?: string
  readonly expectedDispatchDate?: string
  readonly note?: string
  readonly dispatchedQuantity: string
  readonly remainingQuantity: string
  readonly fulfilmentState: 'OPEN' | 'PARTIALLY_FULFILLED' | 'FULFILLED'
}

export interface ReservationFields {
  readonly quantity: string
  readonly reference?: string
  readonly expectedDispatchDate?: string
  readonly note?: string
}

export type OutboundStatus = 'DRAFT' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED'

export interface OutboundLineInput {
  readonly id: string
  readonly productId: string
  readonly quantity: string
  readonly reservationId?: string
  readonly note?: string
}

export interface OutboundLine extends OutboundLineInput {
  readonly sku: string
  readonly productName: string
  readonly stockUnit: string
  readonly returnedQuantity: string
}

export interface OutboundFields {
  readonly customerId?: string
  readonly recipientNote?: string
  readonly plannedDispatchDate?: string
  readonly reference?: string
  readonly carrier?: string
  readonly note?: string
}

export interface OutboundShipmentSummary extends DocumentStamps, OutboundFields {
  readonly code: string
  readonly customerName?: string
  readonly status: OutboundStatus
  readonly dispatchedOn?: string
  readonly deliveredDate?: string
  readonly dispatchReversedAt?: string
  readonly lineCount: number
}

export interface OutboundShipmentDocument extends OutboundShipmentSummary {
  readonly lines: readonly OutboundLine[]
}

/* ── The gateway ───────────────────────────────────────────────────────── */

export interface OperationsGateway {
  listStock(organizationId: string): Promise<readonly StockPosition[]>
  readStock(organizationId: string, productId: string): Promise<StockPosition>
  /** One product's movements, newest first. `before` continues from an earlier page. */
  listProductMovements(organizationId: string, productId: string, page: { limit: number; before?: number }): Promise<readonly StockMovement[]>
  /** The whole ledger, for export. */
  listMovements(organizationId: string): Promise<readonly StockMovement[]>
  postMovement(organizationId: string, input: ManualMovementInput): Promise<StockPosition>
  recordStockCount(organizationId: string, input: { id: string; productId: string; counted: string; expectedPhysical: string; occurredOn: string; note?: string }): Promise<StockPosition>
  reverseMovement(organizationId: string, input: { id: string; movementId: string; note?: string; confirmed?: Confirmed }): Promise<StockPosition>

  listPurchaseOrders(organizationId: string): Promise<readonly PurchaseOrderSummary[]>
  readPurchaseOrder(organizationId: string, id: string): Promise<PurchaseOrderDocument>
  createPurchaseOrder(organizationId: string, id: string, fields: PurchaseOrderFields, lines: readonly PurchaseOrderLineInput[], analysisRef?: AnalysisReference): Promise<PurchaseOrderDocument>
  /** `lines` undefined once the order is placed: its commercial content is frozen. */
  updatePurchaseOrder(organizationId: string, id: string, expectedVersion: number, fields: PurchaseOrderFields, lines?: readonly PurchaseOrderLineInput[]): Promise<PurchaseOrderDocument>
  setPurchaseOrderStatus(organizationId: string, id: string, expectedVersion: number, status: PurchaseOrderStatus, date?: string): Promise<PurchaseOrderDocument>

  listInboundShipments(organizationId: string): Promise<readonly InboundShipmentSummary[]>
  readInboundShipment(organizationId: string, id: string): Promise<InboundShipmentDocument>
  createInboundShipment(organizationId: string, id: string, supplierId: string, tracking: InboundTracking, lines: readonly InboundLineInput[], confirmed?: Confirmed): Promise<InboundShipmentDocument>
  updateInboundShipment(organizationId: string, id: string, expectedVersion: number, tracking: InboundTracking, lines?: readonly InboundLineInput[], confirmed?: Confirmed): Promise<InboundShipmentDocument>
  setInboundShipmentStatus(organizationId: string, id: string, expectedVersion: number, status: InboundStatus, date?: string): Promise<InboundShipmentDocument>
  postReceipt(organizationId: string, input: { id: string; shipmentId: string; expectedVersion: number; receiptDate: string; note?: string; lines: readonly ReceiptLineInput[] }): Promise<InboundShipmentDocument>
  reverseReceipt(organizationId: string, input: { id: string; receiptId: string; expectedVersion: number; note?: string; confirmed?: Confirmed }): Promise<InboundShipmentDocument>

  listReservations(organizationId: string): Promise<readonly Reservation[]>
  createReservation(organizationId: string, input: ReservationFields & { id: string; productId: string; customerId: string }): Promise<Reservation>
  updateReservation(organizationId: string, id: string, expectedVersion: number, fields: ReservationFields): Promise<Reservation>
  setReservationStatus(organizationId: string, id: string, expectedVersion: number, status: 'CLOSED' | 'CANCELLED'): Promise<Reservation>

  listOutboundShipments(organizationId: string): Promise<readonly OutboundShipmentSummary[]>
  readOutboundShipment(organizationId: string, id: string): Promise<OutboundShipmentDocument>
  createOutboundShipment(organizationId: string, id: string, fields: OutboundFields, lines: readonly OutboundLineInput[]): Promise<OutboundShipmentDocument>
  updateOutboundShipment(organizationId: string, id: string, expectedVersion: number, fields: OutboundFields, lines?: readonly OutboundLineInput[]): Promise<OutboundShipmentDocument>
  dispatchOutboundShipment(organizationId: string, id: string, expectedVersion: number, dispatchedOn: string, confirmed?: Confirmed): Promise<OutboundShipmentDocument>
  setOutboundShipmentStatus(organizationId: string, id: string, expectedVersion: number, status: OutboundStatus, date?: string): Promise<OutboundShipmentDocument>
  reverseDispatch(organizationId: string, id: string, expectedVersion: number, note?: string): Promise<OutboundShipmentDocument>
}

const STAMPS = 'id,organization_id,created_at,updated_at,created_by,updated_by,version'
const ORDER_SUMMARY = `${STAMPS},code,supplier_id,supplier_name,currency,status,order_date,expected_date,incoterm,payment_terms,reference,note,line_count,total,shipment_progress,receipt_progress,analysis_ref`
const INBOUND_SUMMARY = `${STAMPS},code,supplier_id,supplier_name,status,reference,carrier,tracking_ref,transport_mode,departure_date,eta,customs_cleared_on,actual_arrival_date,note,purchase_order_id,purchase_order_code,line_count,receipt_progress`
const OUTBOUND_SUMMARY = `${STAMPS},code,customer_id,customer_name,recipient_note,status,planned_dispatch_date,dispatched_on,delivered_date,dispatch_reversed_at,reference,carrier,note,line_count`

/** An absent optional text travels as '' so the parameter is always named. */
const text = (value: string | undefined): string => value ?? ''

export function createOperationsGateway(client: DocumentClient): OperationsGateway {
  const listed = async <T>(view: string, columns: string, organizationId: string): Promise<T[]> =>
    (await client.list(view, columns, organizationId)).map((row) => documentFromRow<T>(row))
  const read = async <T>(view: string, organizationId: string, id: string): Promise<T> => documentFromRow(await client.read(view, organizationId, id))
  const write = async <T>(name: string, organizationId: string, parameters: Record<string, unknown>): Promise<T> =>
    documentFromRow(await client.write(name, organizationId, { p_organization_id: organizationId, ...parameters }))

  const orderParameters = (fields: PurchaseOrderFields) => ({
    p_supplier_id: fields.supplierId, p_currency: fields.currency, p_expected_date: text(fields.expectedDate), p_incoterm: text(fields.incoterm),
    p_payment_terms: text(fields.paymentTerms), p_reference: text(fields.reference), p_note: text(fields.note),
  })
  const trackingParameters = (tracking: InboundTracking) => ({
    p_reference: text(tracking.reference), p_carrier: text(tracking.carrier), p_tracking_ref: text(tracking.trackingRef), p_transport_mode: text(tracking.transportMode),
    p_departure_date: text(tracking.departureDate), p_eta: text(tracking.eta), p_note: text(tracking.note),
  })
  const reservationParameters = (fields: ReservationFields) => ({
    p_quantity: fields.quantity, p_reference: text(fields.reference), p_expected_dispatch_date: text(fields.expectedDispatchDate), p_note: text(fields.note),
  })
  const outboundParameters = (fields: OutboundFields) => ({
    p_customer_id: fields.customerId ?? null, p_recipient_note: text(fields.recipientNote), p_planned_dispatch_date: text(fields.plannedDispatchDate),
    p_reference: text(fields.reference), p_carrier: text(fields.carrier), p_note: text(fields.note),
  })

  return {
    listStock: (organizationId) => listed('stock', '*', organizationId),
    readStock: (organizationId, productId) => read('stock', organizationId, productId),
    listProductMovements: async (organizationId, productId, page) =>
      (await client.newest('inventory_movements', organizationId, { column: 'product_id', value: productId, orderBy: 'sequence', ...page }))
        .map((row) => documentFromRow<StockMovement>(row)),
    listMovements: async (organizationId) => (await client.whole('export_stock_movements', organizationId)).map((row) => documentFromRow<StockMovement>(row)),
    postMovement: (organizationId, input) => write('post_stock_movement', organizationId, {
      p_id: input.id, p_product_id: input.productId, p_type: input.type, p_quantity: input.quantity, p_occurred_on: input.occurredOn, p_reason: text(input.reason),
      p_outbound_shipment_line_id: input.outboundShipmentLineId ?? null, p_note: text(input.note), p_confirmed: input.confirmed ?? [],
    }),
    recordStockCount: (organizationId, input) => write('record_stock_count', organizationId, {
      p_id: input.id, p_product_id: input.productId, p_counted: input.counted, p_expected_physical: input.expectedPhysical, p_occurred_on: input.occurredOn, p_note: text(input.note),
    }),
    reverseMovement: (organizationId, input) => write('reverse_stock_movement', organizationId, {
      p_id: input.id, p_movement_id: input.movementId, p_note: text(input.note), p_confirmed: input.confirmed ?? [],
    }),

    listPurchaseOrders: (organizationId) => listed('purchase_orders', ORDER_SUMMARY, organizationId),
    readPurchaseOrder: (organizationId, id) => read('purchase_orders', organizationId, id),
    createPurchaseOrder: (organizationId, id, fields, lines, analysisRef) => write('create_purchase_order', organizationId, {
      p_id: id, ...orderParameters(fields), p_lines: lines, p_analysis_ref: analysisRef ?? null,
    }),
    updatePurchaseOrder: (organizationId, id, expectedVersion, fields, lines) => write('update_purchase_order', organizationId, {
      p_id: id, p_expected_version: expectedVersion, ...orderParameters(fields), p_lines: lines ?? null,
    }),
    setPurchaseOrderStatus: (organizationId, id, expectedVersion, status, date) => write('set_purchase_order_status', organizationId, {
      p_id: id, p_expected_version: expectedVersion, p_status: status, p_date: text(date),
    }),

    listInboundShipments: (organizationId) => listed('inbound_shipments', INBOUND_SUMMARY, organizationId),
    readInboundShipment: (organizationId, id) => read('inbound_shipments', organizationId, id),
    createInboundShipment: (organizationId, id, supplierId, tracking, lines, confirmed) => write('create_inbound_shipment', organizationId, {
      p_id: id, p_supplier_id: supplierId, ...trackingParameters(tracking), p_lines: lines, p_confirmed: confirmed ?? [],
    }),
    updateInboundShipment: (organizationId, id, expectedVersion, tracking, lines, confirmed) => write('update_inbound_shipment', organizationId, {
      p_id: id, p_expected_version: expectedVersion, ...trackingParameters(tracking),
      p_customs_cleared_on: text(tracking.customsClearedOn), p_actual_arrival_date: text(tracking.actualArrivalDate), p_lines: lines ?? null, p_confirmed: confirmed ?? [],
    }),
    setInboundShipmentStatus: (organizationId, id, expectedVersion, status, date) => write('set_inbound_shipment_status', organizationId, {
      p_id: id, p_expected_version: expectedVersion, p_status: status, p_date: text(date),
    }),
    postReceipt: (organizationId, input) => write('post_warehouse_receipt', organizationId, {
      p_id: input.id, p_inbound_shipment_id: input.shipmentId, p_expected_version: input.expectedVersion, p_receipt_date: input.receiptDate, p_note: text(input.note), p_lines: input.lines,
    }),
    reverseReceipt: (organizationId, input) => write('reverse_warehouse_receipt', organizationId, {
      p_id: input.id, p_receipt_id: input.receiptId, p_expected_version: input.expectedVersion, p_note: text(input.note), p_confirmed: input.confirmed ?? [],
    }),

    listReservations: (organizationId) => listed('inventory_reservations', '*', organizationId),
    createReservation: (organizationId, input) => write('create_inventory_reservation', organizationId, {
      p_id: input.id, p_product_id: input.productId, p_customer_id: input.customerId, ...reservationParameters(input),
    }),
    updateReservation: (organizationId, id, expectedVersion, fields) => write('update_inventory_reservation', organizationId, {
      p_id: id, p_expected_version: expectedVersion, ...reservationParameters(fields),
    }),
    setReservationStatus: (organizationId, id, expectedVersion, status) => write('set_inventory_reservation_status', organizationId, {
      p_id: id, p_expected_version: expectedVersion, p_status: status,
    }),

    listOutboundShipments: (organizationId) => listed('outbound_shipments', OUTBOUND_SUMMARY, organizationId),
    readOutboundShipment: (organizationId, id) => read('outbound_shipments', organizationId, id),
    createOutboundShipment: (organizationId, id, fields, lines) => write('create_outbound_shipment', organizationId, {
      p_id: id, ...outboundParameters(fields), p_lines: lines,
    }),
    updateOutboundShipment: (organizationId, id, expectedVersion, fields, lines) => write('update_outbound_shipment', organizationId, {
      p_id: id, p_expected_version: expectedVersion, ...outboundParameters(fields), p_lines: lines ?? null,
    }),
    dispatchOutboundShipment: (organizationId, id, expectedVersion, dispatchedOn, confirmed) => write('dispatch_outbound_shipment', organizationId, {
      p_id: id, p_expected_version: expectedVersion, p_dispatched_on: dispatchedOn, p_confirmed: confirmed ?? [],
    }),
    setOutboundShipmentStatus: (organizationId, id, expectedVersion, status, date) => write('set_outbound_shipment_status', organizationId, {
      p_id: id, p_expected_version: expectedVersion, p_status: status, p_date: text(date),
    }),
    reverseDispatch: (organizationId, id, expectedVersion, note) => write('reverse_outbound_dispatch', organizationId, {
      p_id: id, p_expected_version: expectedVersion, p_note: text(note),
    }),
  }
}
