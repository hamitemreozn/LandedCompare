/**
 * The whole chain as two people at two computers would work it: compare quotes,
 * order, ship, receive short, reserve, dispatch, take a return, count — and
 * then lose it all and bring it back. After every step the stock figures are
 * compared with what a person would work out on paper.
 */
import { expect, it } from 'vitest'
import { exportOrganizationBackup, readCompanyBackup, restoreOrganization } from '../../backup/cloud'
import { compareProject } from '../../features/analysis/comparison'
import { orderFromComparison, orderObstacle } from '../../features/analysis/orderFromComparison'
import { linesLeftToShip } from '../../features/inbound/shipmentLines'
import { freshOrganization, signedInGateway } from './fixtures'

const id = () => crypto.randomUUID()
const today = new Date().toISOString().slice(0, 10)

it('quote → order → shipment → receipt → reservation → dispatch → return → count → restore', async () => {
  const company = await freshOrganization('pilot', ['MEMBER'])
  const org = company.organizationId
  const office = (await signedInGateway(company.owner.email)).gateway
  const depot = (await signedInGateway(company.members[0]!.email)).gateway
  const [gloves, near, far, hospital] = [id(), id(), id(), id()]
  await office.catalog.createProduct(org, { id: gloves, sku: 'ELD-M', name: 'Eldiven', stockUnit: 'PIECE', defaultPurchaseUnit: 'BOX', unitsPerPurchaseUnit: '100' })
  await office.catalog.createSupplier(org, { id: near, displayName: 'Yakın' })
  await office.catalog.createSupplier(org, { id: far, displayName: 'Uzak' })
  await office.catalog.createCustomer(org, { id: hospital, displayName: 'Hastane' })
  const stock = async () => { const s = await depot.operations.readStock(org, gloves); return [s.physical, s.reserved, s.available, s.onOrder] }

  // 1 050 gloves. Near: 4.85/box of 100 → 11 boxes = 53.35 + 10 freight. Far: 0.04 × 1 050 = 42 + 30 = 72.
  const requirement = id()
  const project = await office.projects.create(org, { id: id(), name: 'Eldiven', baseCurrency: 'USD' })
  const cost = (supplierId: string, fixedAmount: string) => ({ id: id(), supplierId, kind: 'COST' as const, category: 'FREIGHT' as const, fixedAmount, fixedCurrency: 'USD', includeInComparison: true, alreadyIncludedInQuote: false, allocationMethod: 'BY_MERCHANDISE_VALUE' as const })
  const saved = await office.projects.save(org, project.id, project.version, {
    name: 'Eldiven', baseCurrency: 'USD', supplierIds: [near, far], exchangeRates: [], additionalCosts: [cost(near, '10'), cost(far, '30')],
    requirements: [{ id: requirement, productId: gloves, productName: 'Eldiven', sku: 'ELD-M', requiredQuantity: '1050', comparisonUnit: 'PIECE' }],
    quotes: [
      { id: id(), supplierId: near, currency: 'USD', items: [{ id: id(), requirementId: requirement, unitPrice: '4.85', quotedUnit: 'BOX', unitsPerQuotedUnit: '100' }] },
      { id: id(), supplierId: far, currency: 'USD', items: [{ id: id(), requirementId: requirement, unitPrice: '0.04', quotedUnit: 'PIECE' }] },
    ],
  })
  const outcome = compareProject(saved, (supplier) => supplier)
  if (outcome.kind !== 'RESULT') throw new Error('not comparable')
  const winner = outcome.result.supplierResults.find((entry) => entry.rank === 1)!
  expect([winner.supplierId, winner.rankingAmount!.toDecimalString()]).toEqual([near, '63.35'])
  expect(orderObstacle(saved, await office.catalog.listProducts(org), false)).toBeUndefined()

  const draft = orderFromComparison(saved, winner, 2, new Date().toISOString())
  const created = await office.operations.createPurchaseOrder(org, id(), draft.fields, draft.lines, draft.analysisRef)
  const order = await office.operations.setPurchaseOrderStatus(org, created.id, created.version, 'ORDERED', today)
  expect(order).toMatchObject({ total: '53.35', analysisRef: { settledLandedTotal: '63.35' }, lines: [{ orderedQuantity: '11', orderedStockQuantity: '1100' }] })
  expect(await stock()).toEqual(['0', '0', '0', '1100'])

  // The depot receives 10 of 11 boxes: one was damaged.
  const shipment = await office.operations.createInboundShipment(org, id(), near, { transportMode: 'ROAD' }, linesLeftToShip(order))
  const received = await depot.operations.postReceipt(org, {
    id: id(), shipmentId: shipment.id, expectedVersion: shipment.version, receiptDate: today,
    lines: [{ id: id(), inboundShipmentLineId: shipment.lines[0]!.id, receivedQuantity: '10', receivedUnit: 'BOX', unitsPerReceivedUnit: '100', discrepancyReason: 'DAMAGE' }],
  })
  expect(received.receiptProgress).toBe('PARTIAL')
  expect((await stock()).slice(0, 3)).toEqual(['1000', '0', '1000'])
  const current = await office.operations.readPurchaseOrder(org, order.id)
  await office.operations.setPurchaseOrderStatus(org, order.id, current.version, 'CLOSED')
  expect(await stock()).toEqual(['1000', '0', '1000', '0'])

  const reservation = await office.operations.createReservation(org, { id: id(), productId: gloves, customerId: hospital, quantity: '600' })
  expect(await stock()).toEqual(['1000', '600', '400', '0'])
  const outbound = await depot.operations.createOutboundShipment(org, id(), { customerId: hospital }, [{ id: id(), productId: gloves, quantity: '250', reservationId: reservation.id }])
  const sent = await depot.operations.dispatchOutboundShipment(org, outbound.id, outbound.version, today)
  expect(await stock()).toEqual(['750', '350', '400', '0'])

  await depot.operations.postMovement(org, { id: id(), productId: gloves, type: 'CUSTOMER_RETURN', quantity: '20', occurredOn: today, outboundShipmentLineId: sent.lines[0]!.id })
  await depot.operations.recordStockCount(org, { id: id(), productId: gloves, counted: '765', expectedPhysical: '770', occurredOn: today })
  expect(await stock()).toEqual(['765', '350', '415', '0'])
  const ledger = await office.operations.listMovements(org)
  expect(ledger.map((row) => [row.type, row.direction, row.quantity, row.balanceAfter])).toEqual([
    ['PURCHASE_RECEIPT', 'IN', '1000', '1000'], ['CUSTOMER_DISPATCH', 'OUT', '250', '750'], ['CUSTOMER_RETURN', 'IN', '20', '770'], ['NEGATIVE_ADJUSTMENT', 'OUT', '5', '765'],
  ])

  const backup = await readCompanyBackup((await exportOrganizationBackup(office, org)).json)
  await depot.operations.postMovement(org, { id: id(), productId: gloves, type: 'NEGATIVE_ADJUSTMENT', quantity: '700', reason: 'LOSS', occurredOn: today, confirmed: ['NEGATIVE_STOCK'] })
  expect(await restoreOrganization(office, org, backup, id())).toMatchObject({ kind: 'RESTORED', reopened: true })
  expect(await stock()).toEqual(['765', '350', '415', '0'])
  expect((await office.operations.listMovements(org)).map((row) => row.balanceAfter)).toEqual(['1000', '750', '770', '765'])
  // And the company goes on from there: the next order gets the next number.
  const next = await office.operations.createPurchaseOrder(org, id(), draft.fields, draft.lines.map((line) => ({ ...line, id: id() })))
  expect((await office.operations.setPurchaseOrderStatus(org, next.id, next.version, 'ORDERED', today)).code).toMatch(/-0002$/)
})
