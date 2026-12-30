/**
 * Phases 16–19 over real HTTP, with separate signed-in sessions: what two
 * people doing the same thing at the same moment end up with. pgTAP runs in
 * one transaction and cannot ask that question.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { PurchaseOrderLineInput } from '..'
import { addFreshUser, freshOrganization, signedInGateway, type RealGateway } from './fixtures'
import { sql } from './localStack'

const id = () => crypto.randomUUID()
const today = new Date().toISOString().slice(0, 10)

const settle = async (attempts: readonly Promise<unknown>[]) => {
  const outcomes = await Promise.allSettled(attempts)
  return {
    succeeded: outcomes.filter((outcome) => outcome.status === 'fulfilled').length,
    refusals: outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [(outcome.reason as { code: string }).code] : [])),
  }
}

describe('operations over HTTP', () => {
  let org: string
  let a: RealGateway
  let b: RealGateway
  let outsider: RealGateway
  const supplier = id()
  const customer = id()
  let skus = 0

  beforeAll(async () => {
    const company = await freshOrganization('operations', ['MEMBER'])
    org = company.organizationId
    a = await signedInGateway(company.members[0]!.email)
    b = await signedInGateway((await addFreshUser(org, 'operations-colleague', 'MEMBER')).email)
    outsider = await signedInGateway((await freshOrganization('operations-other')).owner.email)
    await a.gateway.catalog.createSupplier(org, { id: supplier, displayName: 'Tedarikçi' })
    await a.gateway.catalog.createCustomer(org, { id: customer, displayName: 'Müşteri' })
  })

  const product = async (opening?: string) => {
    const productId = id()
    await a.gateway.catalog.createProduct(org, { id: productId, sku: `OP-${skus += 1}`, name: `Ürün ${skus}`, stockUnit: 'PIECE' })
    if (opening !== undefined) await a.gateway.operations.postMovement(org, { id: id(), productId, type: 'OPENING_BALANCE', quantity: opening, occurredOn: today })
    return productId
  }
  const shipmentOf = async (productId: string, quantity: string) => {
    const line: PurchaseOrderLineInput = { id: id(), productId, description: 'Ürün', orderedQuantity: quantity, orderedUnit: 'PIECE', unitPrice: '0.0047' }
    const draft = await a.gateway.operations.createPurchaseOrder(org, id(), { supplierId: supplier, currency: 'EUR' }, [line])
    const order = await a.gateway.operations.setPurchaseOrderStatus(org, draft.id, draft.version, 'ORDERED', today)
    return a.gateway.operations.createInboundShipment(org, id(), supplier, { transportMode: 'SEA' }, [
      { id: id(), purchaseOrderLineId: order.lines[0]!.id, shippedQuantity: quantity, shippedUnit: 'PIECE' },
    ])
  }

  it('carries an order through to stock with every digit intact', async () => {
    const productId = await product('0.5')
    const shipment = await shipmentOf(productId, '12345678901234567890.0047')
    const received = await b.gateway.operations.postReceipt(org, {
      id: id(), shipmentId: shipment.id, expectedVersion: shipment.version, receiptDate: today,
      lines: [{ id: id(), inboundShipmentLineId: shipment.lines[0]!.id, receivedQuantity: '12345678901234567890.0047', receivedUnit: 'PIECE' }],
    })
    expect(received).toMatchObject({ status: 'ARRIVED', receiptProgress: 'FULL' })
    const [stock, movements] = await Promise.all([a.gateway.operations.readStock(org, productId), a.gateway.operations.listProductMovements(org, productId, { limit: 10 })])
    expect(stock).toMatchObject({ physical: '12345678901234567890.5047', onOrder: '0' })
    expect(movements.map((movement) => [movement.type, movement.balanceAfter, movement.documentCode])).toEqual([
      ['PURCHASE_RECEIPT', '12345678901234567890.5047', received.receipts[0]!.code], ['OPENING_BALANCE', '0.5', undefined],
    ])
    expect(await a.gateway.operations.listProductMovements(org, productId, { limit: 10, before: movements[0]!.sequence })).toHaveLength(1)
  })

  it('never promises the same stock twice', async () => {
    const productId = await product('100')
    const reserve = (session: RealGateway) => session.gateway.operations.createReservation(org, { id: id(), productId, customerId: customer, quantity: '60' })
    const { succeeded, refusals } = await settle([reserve(a), reserve(b), reserve(a), reserve(b)])
    expect(succeeded).toBe(1)
    expect(refusals).toEqual(Array(3).fill('INSUFFICIENT_AVAILABLE'))
    expect(await a.gateway.operations.readStock(org, productId)).toMatchObject({ physical: '100', reserved: '60', available: '40' })
  })

  it('receives a shipment once when two people receive it at once', async () => {
    const productId = await product()
    const shipment = await shipmentOf(productId, '10')
    const receive = (session: RealGateway) => session.gateway.operations.postReceipt(org, {
      id: id(), shipmentId: shipment.id, expectedVersion: shipment.version, receiptDate: today,
      lines: [{ id: id(), inboundShipmentLineId: shipment.lines[0]!.id, receivedQuantity: '10', receivedUnit: 'PIECE' }],
    })
    expect(await settle([receive(a), receive(b)])).toEqual({ succeeded: 1, refusals: ['STALE_WRITE'] })
    expect((await a.gateway.operations.readStock(org, productId)).physical).toBe('10')
  })

  it('posts a retried movement once', async () => {
    const productId = await product('5')
    const movement = { id: id(), productId, type: 'POSITIVE_ADJUSTMENT', quantity: '1', occurredOn: today, reason: 'OTHER' } as const
    expect(await settle([a.gateway.operations.postMovement(org, movement), a.gateway.operations.postMovement(org, movement)])).toEqual({ succeeded: 1, refusals: ['DUPLICATE_KEY'] })
    expect((await a.gateway.operations.readStock(org, productId)).physical).toBe('6')
  })

  it('dispatches many shipments at once with no deadlock, no lost update and no repeated number', async () => {
    const first = await product('100')
    const second = await product('100')
    // Every other shipment names the products in the opposite order.
    const shipments = await Promise.all(Array.from({ length: 8 }, (_, index) => {
      const lines = [first, second].map((productId) => ({ id: id(), productId, quantity: '15' }))
      return (index % 2 === 0 ? a : b).gateway.operations.createOutboundShipment(org, id(), { customerId: customer }, index % 2 === 0 ? lines : lines.reverse())
    }))
    expect(new Set(shipments.map((shipment) => shipment.code)).size).toBe(8)
    const { succeeded, refusals } = await settle(shipments.map((shipment, index) =>
      (index % 2 === 0 ? a : b).gateway.operations.dispatchOutboundShipment(org, shipment.id, shipment.version, today)))
    // 6 × 15 = 90 fit in 100; the other two are told, not squeezed in.
    expect(succeeded).toBe(6)
    expect(refusals).toEqual(['NEGATIVE_STOCK', 'NEGATIVE_STOCK'])
    for (const productId of [first, second]) expect((await a.gateway.operations.readStock(org, productId)).physical).toBe('10')
  })

  it('fixes the stock unit of a product that has moved', async () => {
    const productId = await product('1')
    const stored = await a.gateway.catalog.readProduct(org, productId)
    await expect(a.gateway.catalog.updateProduct(org, stored.version, { id: productId, sku: stored.sku, name: stored.name, stockUnit: 'BOX' })).rejects.toMatchObject({ code: 'STOCK_UNIT_LOCKED' })
  })

  it('shows and grants another company nothing', async () => {
    const productId = await product('7')
    const { succeeded, refusals } = await settle([
      outsider.gateway.operations.listStock(org), outsider.gateway.operations.listMovements(org), outsider.gateway.operations.listPurchaseOrders(org),
      outsider.gateway.operations.listInboundShipments(org), outsider.gateway.operations.listReservations(org), outsider.gateway.operations.listOutboundShipments(org),
      outsider.gateway.operations.listProductMovements(org, productId, { limit: 5 }),
      outsider.gateway.operations.postMovement(org, { id: id(), productId, type: 'POSITIVE_ADJUSTMENT', quantity: '1', occurredOn: today, reason: 'OTHER' }),
    ])
    expect(succeeded).toBe(0)
    expect(refusals).toEqual(Array(8).fill('NO_MEMBERSHIP'))
    expect(await sql(`select count(*) from app_data.inventory_movements where product_id = '${productId}';`)).toBe('1')
  })
})
