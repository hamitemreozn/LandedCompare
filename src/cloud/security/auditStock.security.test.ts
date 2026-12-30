/**
 * Audits B and C under real concurrency: several signed-in people doing
 * random, legal and illegal things to the same few products at once.
 *
 * Nothing here knows what the answer should be. Afterwards the raw tables are
 * asked, by a query that shares no code with the application, whether any rule
 * of docs/DATA_MODEL.md §11 was broken by anyone. Each operation may be
 * refused, but only with a rule's own name: a deadlock, a constraint or a lost
 * update shows up as a code that is not on the list.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { CONFIRMABLE_REFUSALS, isCloudError, OPERATION_REFUSALS } from '..'
import { linesLeftToShip } from '../../features/inbound/shipmentLines'
import { addFreshUser, freshOrganization, signedInGateway, type RealGateway } from './fixtures'
import { sql } from './localStack'

const id = () => crypto.randomUUID()
const today = new Date().toISOString().slice(0, 10)
const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!
const amount = () => String(pick([1, 3, 7, 12, 20, 45])) + pick(['', '', '.5', '.0047'])
const EXPECTED: readonly string[] = [...OPERATION_REFUSALS, 'STALE_WRITE', 'RECORD_INVALID']

/** One row per broken rule; no rows is the only good answer. */
const violations = (org: string) => sql(`
with m as (select *, case direction when 'IN' then quantity else -quantity end as signed from app_data.inventory_movements where organization_id = '${org}'),
running as (select *, sum(signed) over (partition by product_id order by sequence) as balance from m),
physical as (select product_id, sum(signed) as quantity from m group by product_id),
received as (select l.inbound_shipment_line_id as line, sum(m.signed) as quantity from m join app_data.warehouse_receipt_lines l on l.id = m.warehouse_receipt_line_id group by 1),
gone as (select outbound_shipment_line_id as line, -sum(signed) filter (where type = 'CUSTOMER_DISPATCH') as sent, sum(signed) filter (where type = 'CUSTOMER_RETURN') as back from m where outbound_shipment_line_id is not null group by 1)
select string_agg(problem, E'\\n') from (
  select 'I1 stock is not the sum of movements: ' || s.sku from api.stock s left join physical p on p.product_id = s.id where s.organization_id = '${org}' and s.physical::numeric <> coalesce(p.quantity, 0)
  union all select 'the last balance shown is not the stock: ' || v.product_id from (select distinct on (product_id) product_id, balance_after from api.inventory_movements where organization_id = '${org}' order by product_id, sequence desc) v join physical p using (product_id) where v.balance_after::numeric <> p.quantity
  union all select 'below zero without a confirmation: ' || id from running where direction = 'OUT' and balance < 0 and not negative_confirmed
  union all select 'I3 available is not physical less reserved: ' || sku from api.stock where organization_id = '${org}' and available::numeric <> physical::numeric - reserved::numeric
  union all select 'I2 reserved: ' || s.sku from api.stock s where s.organization_id = '${org}' and s.reserved::numeric <> coalesce((select sum(greatest(0, r.quantity - coalesce((select sum(g.sent) from app_data.outbound_shipment_lines l join gone g on g.line = l.id where l.reservation_id = r.id), 0))) from app_data.inventory_reservations r where r.product_id = s.id and r.status = 'ACTIVE'), 0)
  union all select 'I10 a reversal does not mirror its movement: ' || r.id from m r join m o on o.id = r.reversal_of_movement_id where (r.product_id, r.type, r.quantity) is distinct from (o.product_id, o.type, o.quantity) or r.direction = o.direction or o.reversal_of_movement_id is not null
  union all select 'I11 unit: ' || m.id from m join app_data.products p on p.id = m.product_id where p.stock_unit <> m.unit
  union all select 'I7 a receipt line and its movement disagree: ' || l.id from app_data.warehouse_receipt_lines l join app_data.warehouse_receipts r on r.id = l.receipt_id left join m on m.warehouse_receipt_line_id = l.id where l.organization_id = '${org}' group by l.id, r.reverses_receipt_id having coalesce(sum(m.signed), 0) <> l.received_quantity * coalesce(l.units_per_received_unit, 1) * case when r.reverses_receipt_id is null then 1 else -1 end
  union all select 'I7 a dispatched line and its movements disagree: ' || l.id from app_data.outbound_shipment_lines l join app_data.outbound_shipments h on h.id = l.outbound_shipment_id left join gone g on g.line = l.id where h.organization_id = '${org}' and coalesce(g.sent, 0) <> case when h.status in ('DISPATCHED','DELIVERED') and h.dispatch_reversed_at is null then l.quantity else 0 end
  union all select 'more came back than went out: ' || line from gone where coalesce(back, 0) > coalesce(sent, 0) or coalesce(back, 0) < 0
  union all select 'I12 goods received on a cancelled shipment: ' || h.code from app_data.inbound_shipments h join app_data.inbound_shipment_lines l on l.inbound_shipment_id = h.id join received r on r.line = l.id where h.organization_id = '${org}' and h.status = 'CANCELLED' and r.quantity <> 0
  union all select 'I12 a cancelled order with a live shipment: ' || o.code from app_data.purchase_orders o join app_data.purchase_order_lines pl on pl.purchase_order_id = o.id join app_data.inbound_shipment_lines l on l.purchase_order_line_id = pl.id join app_data.inbound_shipments h on h.id = l.inbound_shipment_id where o.organization_id = '${org}' and o.status = 'CANCELLED' and h.status <> 'CANCELLED'
  union all select 'incoming does not add up to on order: ' || sku from api.stock where organization_id = '${org}' and on_order::numeric <> not_shipped::numeric + in_transit::numeric + in_customs::numeric + arrived::numeric
  union all select 'numbers with a gap or a repeat: ' || split_part(code, '-', 1) from (select code from app_data.outbound_shipments where organization_id = '${org}' union all select code from app_data.inbound_shipments where organization_id = '${org}' union all select code from app_data.warehouse_receipts where organization_id = '${org}' union all select code from app_data.purchase_orders where organization_id = '${org}' and code is not null) c group by split_part(code, '-', 1) having count(*) <> max(split_part(code, '-', 3)::int) or count(distinct code) <> count(*)
) x(problem)`)

describe('stock and documents while several people work', () => {
  let org: string
  let sessions: RealGateway[]
  const [supplier, customer, other] = [id(), id(), id()]
  let count = 0
  const product = async (opening?: string) => {
    const productId = id()
    const { gateway } = sessions[0]!
    await gateway.catalog.createProduct(org, { id: productId, sku: `AU-${count += 1}`, name: `Ürün ${count}`, stockUnit: 'PIECE' })
    if (opening !== undefined) await gateway.operations.postMovement(org, { id: id(), productId, type: 'OPENING_BALANCE', quantity: opening, occurredOn: today })
    return productId
  }

  beforeAll(async () => {
    const company = await freshOrganization('audit', [])
    org = company.organizationId
    const emails = [company.owner.email, (await addFreshUser(org, 'audit-2', 'MEMBER')).email, (await addFreshUser(org, 'audit-3', 'MEMBER')).email]
    sessions = await Promise.all(emails.map((email) => signedInGateway(email)))
    const { catalog } = sessions[0]!.gateway
    await catalog.createSupplier(org, { id: supplier, displayName: 'S' })
    await catalog.createCustomer(org, { id: customer, displayName: 'A' })
    await catalog.createCustomer(org, { id: other, displayName: 'B' })
  })

  it('breaks no rule in several hundred random operations at once', async () => {
    const products = await Promise.all([product('100'), product('60'), product()])
    const done: Record<string, number> = {}
    const unexpected: string[] = []

    async function step({ gateway: { operations: o } }: RealGateway): Promise<string> {
      const productId = pick(products)
      const confirmed = Math.random() < 0.3 ? CONFIRMABLE_REFUSALS : []
      const action = pick(['order', 'ship', 'ship', 'move', 'receive', 'receive', 'unreceive', 'reserve', 'reserve', 'edit', 'release', 'pack', 'pack', 'send', 'send', 'send', 'unsend', 'return', 'adjust', 'count', 'undo', 'close'])
      switch (action) {
        case 'order': {
          const boxes = Math.random() < 0.5
          const draft = await o.createPurchaseOrder(org, id(), { supplierId: supplier, currency: 'USD' }, products.slice(0, pick([1, 2, 3])).map((each) => ({
            id: id(), productId: each, description: 'x', orderedQuantity: amount(), orderedUnit: boxes ? 'BOX' : 'PIECE', ...(boxes ? { unitsPerOrderedUnit: '12' } : {}), unitPrice: '1.1' })))
          await o.setPurchaseOrderStatus(org, draft.id, draft.version, 'ORDERED', today)
          break
        }
        case 'ship': {
          const order = await o.readPurchaseOrder(org, pick((await o.listPurchaseOrders(org)).filter((row) => row.status !== 'DRAFT')).id)
          const lines = linesLeftToShip(order)
          if (lines.length > 0) await o.createInboundShipment(org, id(), supplier, {}, lines, confirmed)
          break
        }
        case 'move': {
          const shipment = pick(await o.listInboundShipments(org))
          await o.setInboundShipmentStatus(org, shipment.id, shipment.version, pick(['IN_TRANSIT', 'IN_CUSTOMS', 'ARRIVED', 'CLOSED', 'CANCELLED']), today)
          break
        }
        case 'receive': {
          const shipment = await o.readInboundShipment(org, pick(await o.listInboundShipments(org)).id)
          await o.postReceipt(org, { id: id(), shipmentId: shipment.id, expectedVersion: shipment.version, receiptDate: today, lines: shipment.lines.map((line) => ({
            id: id(), inboundShipmentLineId: line.id, receivedQuantity: amount(), receivedUnit: 'PIECE', discrepancyReason: 'OTHER' as const })) })
          break
        }
        case 'unreceive': {
          const shipment = await o.readInboundShipment(org, pick(await o.listInboundShipments(org)).id)
          if (shipment.receipts.length > 0) await o.reverseReceipt(org, { id: id(), receiptId: pick(shipment.receipts).id, expectedVersion: shipment.version, confirmed })
          break
        }
        case 'reserve': await o.createReservation(org, { id: id(), productId, customerId: pick([customer, other]), quantity: amount() }); break
        case 'edit': { const row = pick(await o.listReservations(org)); await o.updateReservation(org, row.id, row.version, { quantity: amount() }); break }
        case 'release': { const row = pick(await o.listReservations(org)); await o.setReservationStatus(org, row.id, row.version, pick(['CLOSED', 'CANCELLED'])); break }
        case 'pack': {
          const mine = (await o.listReservations(org)).filter((row) => row.customerId === customer && row.status === 'ACTIVE')
          await o.createOutboundShipment(org, id(), { customerId: customer }, [...products].reverse().slice(0, pick([1, 2, 3])).map((each) => {
            const reservation = mine.find((row) => row.productId === each)
            return { id: id(), productId: each, quantity: amount(), ...(reservation === undefined ? {} : { reservationId: reservation.id }) }
          }))
          break
        }
        case 'send': { const row = pick((await o.listOutboundShipments(org)).filter((each) => each.status === 'DRAFT')); await o.dispatchOutboundShipment(org, row.id, row.version, today, confirmed); break }
        case 'unsend': { const row = pick((await o.listOutboundShipments(org)).filter((each) => each.status === 'DISPATCHED')); await o.reverseDispatch(org, row.id, row.version); break }
        case 'return': {
          const shipment = await o.readOutboundShipment(org, pick((await o.listOutboundShipments(org)).filter((each) => each.status === 'DISPATCHED')).id)
          const line = pick(shipment.lines)
          await o.postMovement(org, { id: id(), productId: line.productId, type: 'CUSTOMER_RETURN', quantity: amount(), occurredOn: today, outboundShipmentLineId: line.id })
          break
        }
        case 'adjust': await o.postMovement(org, { id: id(), productId, type: pick(['POSITIVE_ADJUSTMENT', 'NEGATIVE_ADJUSTMENT']), quantity: amount(), occurredOn: today, reason: 'OTHER', confirmed }); break
        case 'count': { const stock = await o.readStock(org, productId); await o.recordStockCount(org, { id: id(), productId, counted: amount(), expectedPhysical: stock.physical, occurredOn: today }); break }
        case 'undo': { const row = pick(await o.listProductMovements(org, productId, { limit: 20 })); await o.reverseMovement(org, { id: id(), movementId: row.id, confirmed }); break }
        case 'close': { const row = pick((await o.listPurchaseOrders(org)).filter((each) => each.status !== 'DRAFT')); await o.setPurchaseOrderStatus(org, row.id, row.version, pick(['CLOSED', 'ORDERED', 'CANCELLED'])); break }
      }
      return action
    }

    // Nine hands on three sessions.
    await Promise.all(Array.from({ length: 9 }, async (_, hand) => {
      for (let turn = 0; turn < 60; turn += 1) {
        try {
          const action = await step(sessions[hand % sessions.length]!)
          done[action] = (done[action] ?? 0) + 1
        } catch (cause) {
          // `pick` of an empty list: nothing of that kind exists yet.
          if (cause instanceof TypeError) continue
          // A list that changed on every attempt to read it whole gives up rather than answer with part of it.
          if (isCloudError(cause) && cause.message.includes('kept changing')) continue
          if (!isCloudError(cause) || !EXPECTED.includes(cause.code)) unexpected.push(isCloudError(cause) ? `${cause.code}: ${cause.message}` : String(cause))
        }
      }
    }))

    expect(unexpected).toEqual([])
    // The run means something only if each kind of posting really happened.
    for (const action of ['receive', 'send', 'reserve', 'adjust', 'ship']) expect(done[action] ?? 0, action).toBeGreaterThan(0)
    expect(await violations(org)).toBe('')
  }, 90_000)

  it('never lets a burst on one product use stock twice', async () => {
    // Every write here asks before it touches promised stock, and nobody says
    // yes, so stock that is free can never fall below zero.
    for (let round = 0; round < 12; round += 1) {
      const productId = await product('50')
      const drafts = await Promise.all(Array.from({ length: 6 }, (_, index) =>
        sessions[index % 3]!.gateway.operations.createOutboundShipment(org, id(), { customerId: customer }, [{ id: id(), productId, quantity: '20' }])))
      const outcomes = await Promise.allSettled([
        ...drafts.map((draft, index) => sessions[index % 3]!.gateway.operations.dispatchOutboundShipment(org, draft.id, draft.version, today)),
        ...Array.from({ length: 6 }, (_, index) => sessions[index % 3]!.gateway.operations.createReservation(org, { id: id(), productId, customerId: other, quantity: '20' })),
        ...Array.from({ length: 6 }, (_, index) => sessions[index % 3]!.gateway.operations.postMovement(org, { id: id(), productId, type: 'SUPPLIER_RETURN', quantity: '20', occurredOn: today })),
      ])
      // 50 covers two of the eighteen, whichever two came first.
      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled'), `round ${round}`).toHaveLength(2)
      expect((await sessions[0]!.gateway.operations.readStock(org, productId)).available).toBe('10')
    }
    expect(await violations(org)).toBe('')
  }, 60_000)

  it('counts two shipments of one order one after the other', async () => {
    const productId = await product()
    const [a, b] = [sessions[1]!.gateway.operations, sessions[2]!.gateway.operations]
    const draft = await a.createPurchaseOrder(org, id(), { supplierId: supplier, currency: 'USD' }, [{ id: id(), productId, description: 'x', orderedQuantity: '100', orderedUnit: 'PIECE', unitPrice: '1' }])
    const order = await a.setPurchaseOrderStatus(org, draft.id, draft.version, 'ORDERED', today)
    const outcomes = await Promise.allSettled([a, b, a, b].map((each) => each.createInboundShipment(org, id(), supplier, {}, linesLeftToShip(order))))
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
    const refusals = outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason as { code: string; details: unknown }] : []))
    expect(refusals.map(({ code, details }) => ({ code, details }))).toEqual(Array(3).fill({ code: 'OVER_SHIPMENT', details: { products: `AU-${count}` } }))
  })

  it('does not let a stock unit change under an order line being written', async () => {
    const productId = await product()
    const userId = await sql(`select user_id from app_data.memberships where organization_id = '${org}' and role = 'OWNER'`)
    const line = JSON.stringify([{ id: id(), productId, description: 'x', orderedQuantity: '10', orderedUnit: 'PIECE', unitPrice: '1' }])
    const writing = sql(`begin; select set_config('request.jwt.claims', '{"sub":"${userId}","role":"authenticated"}', true); set local role authenticated;
      select id from api.create_purchase_order('${id()}', '${org}', '${supplier}', 'USD', '', '', '', '', '', '${line}', null); select pg_sleep(1.2); commit;`)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const { catalog } = sessions[0]!.gateway
    const stored = await catalog.readProduct(org, productId)
    await expect(catalog.updateProduct(org, stored.version, { id: productId, sku: stored.sku, name: stored.name, stockUnit: 'KG' })).rejects.toMatchObject({ code: 'STOCK_UNIT_LOCKED' })
    await writing
  })
})
