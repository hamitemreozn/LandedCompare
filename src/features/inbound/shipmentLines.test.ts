import { describe, expect, it } from 'vitest'
import { documentFromRow } from '../../cloud/documents'
import type { PurchaseOrderDocument, PurchaseOrderLine } from '../../cloud'
import { orderRow } from '../../test/operationRows'
import { linesLeftToShip } from './shipmentLines'

const order = documentFromRow<PurchaseOrderDocument>(orderRow())
const left = (values: Partial<PurchaseOrderLine>) => linesLeftToShip({ ...order, lines: [{ ...order.lines[0]!, ...values }] })
  .map(({ shippedQuantity, shippedUnit, unitsPerShippedUnit }) => [shippedQuantity, shippedUnit, unitsPerShippedUnit])

describe('what a new shipment starts with', () => {
  it('is what the server says no other shipment carries or has brought', () => {
    expect(left({})).toEqual([['6', 'BOX', '100']])
    // Everything was shipped once, 60 pieces of it never came.
    expect(left({ shippedStockQuantity: '1000', receivedStockQuantity: '940', leftToShipStockQuantity: '60' })).toEqual([['60', 'PIECE', undefined]])
    expect(left({ leftToShipStockQuantity: '0' })).toEqual([])
  })
})
