/**
 * A chosen offer → a draft purchase order.
 *
 * Quantities are the engine's resolved ones (after MOQ and pack rounding), in
 * the unit the supplier quoted, at the price the supplier quoted. The result
 * the choice rested on travels along as a snapshot: a later change to the
 * project never rewrites why this order was placed.
 */
import type { SupplierComparisonEntry } from '../../comparison/SupplierComparison'
import type { AnalysisReference, ProductRecord, ProjectDocument, PurchaseOrderFields, PurchaseOrderLineInput } from '../../cloud'
import { parseExactDecimal } from '../../domain/monetary/decimal'

/** Why no order can be made from this project yet; undefined when one can. */
export function orderObstacle(project: ProjectDocument, products: readonly ProductRecord[], dirty: boolean): 'saveFirst' | 'linkFirst' | 'unitChanged' | undefined {
  if (dirty) return 'saveFirst'
  if (project.requirements.some((line) => line.productId === undefined)) return 'linkFirst'
  const units = new Map(products.map((product) => [product.id, product.stockUnit]))
  return project.requirements.some((line) => units.get(line.productId!) !== line.comparisonUnit) ? 'unitChanged' : undefined
}

export function orderFromComparison(project: ProjectDocument, entry: SupplierComparisonEntry, comparedSupplierCount: number, decidedAt: string): {
  readonly fields: PurchaseOrderFields
  readonly lines: readonly PurchaseOrderLineInput[]
  readonly analysisRef: AnalysisReference
} {
  const quote = project.quotes.find((candidate) => candidate.supplierId === entry.supplierId)
  if (quote === undefined || entry.lines === undefined || entry.rankingAmount === undefined) throw new Error('only a complete offer becomes an order')
  const lines = entry.lines.map((line): PurchaseOrderLineInput => {
    const requirement = project.requirements.find((candidate) => candidate.id === line.requirementId)!
    const item = quote.items.find((candidate) => candidate.requirementId === line.requirementId)!
    const resolved = parseExactDecimal(line.resolvedQuantity.toDecimalString())
    const base = {
      id: crypto.randomUUID(), productId: requirement.productId!, description: requirement.productName, unitPrice: item.unitPrice,
      sourceQuoteItemId: item.id, sourceRequirementId: requirement.id,
    }
    if (item.unitsPerQuotedUnit === undefined) return { ...base, orderedQuantity: resolved.toFixed(), orderedUnit: item.quotedUnit }
    const factor = parseExactDecimal(item.unitsPerQuotedUnit)
    const packs = resolved.dividedBy(factor)
    // The engine rounds up to whole packs, so this holds; ordering anything else would be a different decision.
    if (!packs.isInteger()) throw new Error('a resolved quantity is not a whole number of packs')
    return { ...base, orderedQuantity: packs.toFixed(), orderedUnit: item.quotedUnit, unitsPerOrderedUnit: item.unitsPerQuotedUnit }
  })
  return {
    fields: { supplierId: entry.supplierId, currency: quote.currency, incoterm: quote.incoterm, paymentTerms: quote.paymentTerms },
    lines,
    analysisRef: {
      projectId: project.id, projectName: project.name, quoteId: quote.id, baseCurrency: project.baseCurrency,
      exchangeRates: project.exchangeRates.map(({ fromCurrency, rate }) => ({ fromCurrency, rate })),
      settledLandedTotal: entry.rankingAmount.toDecimalString(), comparedSupplierCount, decidedAt,
    },
  }
}
