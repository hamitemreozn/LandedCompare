import type { InboundLineInput, PurchaseOrderDocument } from '../../cloud'
import { parseExactDecimal } from '../../domain/monetary/decimal'

/**
 * What a new shipment for an order starts with: every line's unshipped
 * remainder. In the ordered unit when that is what remains whole, otherwise
 * in the stock unit — never a rounded number of boxes.
 */
export function linesLeftToShip(order: PurchaseOrderDocument): InboundLineInput[] {
  return order.lines.flatMap((line): InboundLineInput[] => {
    const left = parseExactDecimal(line.orderedStockQuantity).minus(parseExactDecimal(line.shippedStockQuantity))
    if (left.lessThanOrEqualTo(0)) return []
    const base = { id: crypto.randomUUID(), purchaseOrderLineId: line.id }
    if (line.unitsPerOrderedUnit !== undefined) {
      const factor = parseExactDecimal(line.unitsPerOrderedUnit)
      if (left.modulo(factor).isZero()) return [{ ...base, shippedQuantity: left.dividedBy(factor).toFixed(), shippedUnit: line.orderedUnit, unitsPerShippedUnit: line.unitsPerOrderedUnit }]
      return [{ ...base, shippedQuantity: left.toFixed(), shippedUnit: line.stockUnit }]
    }
    return [{ ...base, shippedQuantity: left.toFixed(), shippedUnit: line.orderedUnit }]
  })
}
