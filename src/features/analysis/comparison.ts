/**
 * Project content → the engine's input. The only place the two meet.
 *
 * The engine is unchanged and remains the only thing that calculates; this
 * module builds its value objects from exact text and hands them over.
 */
import { createAdditionalCost, type AdditionalCost } from '../../calculation/AdditionalCost'
import { ExchangeRate } from '../../calculation/ExchangeRate'
import { ExchangeRateTable } from '../../calculation/ExchangeRateTable'
import { Percentage } from '../../calculation/Percentage'
import type { ProjectContent } from '../../cloud'
import { InvalidComparisonInputError, type ComparisonStructuralIssueCode } from '../../comparison/ComparisonStructuralValidation'
import { compareSuppliers, type SupplierComparisonResult } from '../../comparison/SupplierComparison'
import { Money } from '../../domain/monetary/Money'
import { createProject } from '../../domain/project/Project'
import { Quantity } from '../../domain/quantity/Quantity'
import { createQuote } from '../../domain/quote/Quote'
import { createQuoteItem } from '../../domain/quote/QuoteItem'
import { createRequirementItem } from '../../domain/requirement/RequirementItem'

export type ComparisonOutcome =
  | { readonly kind: 'RESULT'; readonly result: SupplierComparisonResult }
  /** Nothing to compare yet — an empty project, not a fault. */
  | { readonly kind: 'NOT_COMPARABLE'; readonly reason: ComparisonStructuralIssueCode | 'NO_SUPPLIERS' }

export function compareProject(content: ProjectContent, supplierName: (id: string) => string): ComparisonOutcome {
  if (content.supplierIds.length === 0) return { kind: 'NOT_COMPARABLE', reason: 'NO_SUPPLIERS' }
  const project = createProject({
    id: 'project', name: content.name || '-', baseCurrency: content.baseCurrency, createdAt: '', updatedAt: '',
    requirements: content.requirements.map((line) => createRequirementItem({
      id: line.id, productName: line.productName, sku: line.sku, productId: line.productId,
      requiredQuantity: line.requiredQuantity, comparisonUnit: line.comparisonUnit,
    })),
    suppliers: content.supplierIds.map((id) => ({ id, displayName: supplierName(id) })),
    quotes: content.quotes.map((quote) => createQuote({
      ...quote,
      items: quote.items.map((item) => createQuoteItem({
        id: item.id, requirementId: item.requirementId, quotedUnitPrice: Money.fromString(item.unitPrice, quote.currency), quotedUnit: item.quotedUnit,
        unitsPerQuotedUnit: item.unitsPerQuotedUnit === undefined ? undefined : Quantity.fromString(item.unitsPerQuotedUnit),
        moq: item.moq === undefined ? undefined : Quantity.fromString(item.moq),
      })),
    })),
  })

  const costsBySupplierId: Record<string, AdditionalCost[]> = {}
  for (const cost of content.additionalCosts) {
    (costsBySupplierId[cost.supplierId] ??= []).push(createAdditionalCost({
      id: cost.id, kind: cost.kind, category: cost.category, label: cost.label,
      fixedAmount: cost.fixedAmount === undefined ? undefined : Money.fromString(cost.fixedAmount, cost.fixedCurrency!),
      percentage: cost.percentageRate === undefined ? undefined : { rate: Percentage.fromString(cost.percentageRate), base: cost.percentageBase! },
      includeInComparison: cost.includeInComparison, alreadyIncludedInQuote: cost.alreadyIncludedInQuote, allocationMethod: cost.allocationMethod,
    }))
  }

  const exchangeRateTable = ExchangeRateTable.create(
    content.baseCurrency,
    content.exchangeRates.map((rate) => ExchangeRate.fromString(rate.fromCurrency, content.baseCurrency, rate.rate)),
  )
  try {
    return {
      kind: 'RESULT',
      result: compareSuppliers({
        project, exchangeRateTable, costsBySupplierId,
        minorUnitOverrides: content.baseMinorUnit === undefined ? undefined : { [content.baseCurrency]: content.baseMinorUnit },
      }),
    }
  } catch (cause) {
    if (cause instanceof InvalidComparisonInputError) return { kind: 'NOT_COMPARABLE', reason: cause.code }
    throw cause
  }
}
