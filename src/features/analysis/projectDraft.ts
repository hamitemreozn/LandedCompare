/**
 * The project editor's working copy, and its two conversions.
 *
 * A draft holds text exactly as typed; `readDraft` turns it into the exact
 * content one save sends, or into errors keyed by the field they belong to.
 * The comparison is computed from the same `readDraft`, so what the screen
 * compares and what the server stores cannot be two different readings of one
 * form.
 */
import { evaluationStageOf, type CostCategory, type CostKind, type PercentageBase } from '../../calculation/AdditionalCost'
import type { AllocationMethod } from '../../calculation/Allocation'
import { Percentage } from '../../calculation/Percentage'
import type { ProjectContent, ProjectCost, ProjectDocument, ProjectQuote, ProjectQuoteItem, ProjectRequirement } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { formatDecimalForInput, parseDecimalInput } from '../shared/decimalInput'
import { readExact, type ExactInputRules } from '../shared/exactInput'
import { optionalText } from '../shared/masterData'

/** Settled to two digits by the engine itself; every other base currency needs its digits stated. */
export const BUILT_IN_CURRENCIES = ['TRY', 'USD', 'EUR'] as const

export interface RequirementDraft {
  readonly id: string
  readonly productId: string
  readonly productName: string
  readonly sku: string
  readonly quantity: string
  readonly unit: string
}

export interface PriceDraft {
  readonly id: string
  readonly unitPrice: string
  readonly quotedUnit: string
  readonly unitsPerQuotedUnit: string
  readonly moq: string
}

export interface CostDraft {
  readonly id: string
  readonly kind: CostKind
  readonly category: CostCategory
  readonly label: string
  readonly basis: 'FIXED' | 'PERCENTAGE'
  readonly amount: string
  readonly currency: string
  readonly rate: string
  readonly base: PercentageBase
  readonly includeInComparison: boolean
  readonly alreadyIncludedInQuote: boolean
  readonly allocationMethod: AllocationMethod
}

export interface OfferDraft {
  readonly supplierId: string
  readonly quoteId: string
  readonly currency: string
  readonly quoteDate: string
  readonly incoterm: string
  readonly paymentTerms: string
  readonly leadTime: string
  readonly warranty: string
  readonly notes: string
  /** Keyed by requirement id. An empty unit price means "not quoted". */
  readonly prices: Readonly<Record<string, PriceDraft>>
  readonly costs: readonly CostDraft[]
}

export interface ProjectDraft {
  readonly name: string
  readonly baseCurrency: string
  readonly baseMinorUnit: string
  readonly note: string
  readonly requirements: readonly RequirementDraft[]
  readonly offers: readonly OfferDraft[]
  /** Keyed by the currency converted FROM; the base currency is the target. */
  readonly rates: Readonly<Record<string, string>>
}

export const newId = (): string => crypto.randomUUID()

export function emptyRequirement(): RequirementDraft {
  return { id: newId(), productId: '', productName: '', sku: '', quantity: '', unit: '' }
}

export function emptyPrice(unit: string): PriceDraft {
  return { id: newId(), unitPrice: '', quotedUnit: unit, unitsPerQuotedUnit: '', moq: '' }
}

export function emptyOffer(supplierId: string, currency: string): OfferDraft {
  return {
    supplierId, quoteId: newId(), currency, quoteDate: '', incoterm: '', paymentTerms: '', leadTime: '', warranty: '', notes: '', prices: {}, costs: [],
  }
}

export function emptyCost(currency: string): CostDraft {
  return {
    id: newId(), kind: 'COST', category: 'FREIGHT', label: '', basis: 'FIXED', amount: '', currency, rate: '', base: 'MERCHANDISE',
    includeInComparison: true, alreadyIncludedInQuote: false, allocationMethod: 'BY_MERCHANDISE_VALUE',
  }
}

/** The percentage bases a cost of this kind and category may use without being circular. */
export function allowedBases(kind: CostKind, category: CostCategory): readonly PercentageBase[] {
  switch (evaluationStageOf({ kind, category })) {
    case 'DISCOUNT': return ['MERCHANDISE']
    case 'FREIGHT_INSURANCE': return ['MERCHANDISE', 'MERCHANDISE_AFTER_DISCOUNT']
    default: return ['MERCHANDISE', 'MERCHANDISE_AFTER_DISCOUNT', 'MERCHANDISE_PLUS_FREIGHT_INSURANCE']
  }
}

export function draftFromProject(project: ProjectDocument, locale: SupportedLocale): ProjectDraft {
  const shown = (value: string | undefined): string => (value === undefined ? '' : formatDecimalForInput(value, locale))
  return {
    name: project.name,
    baseCurrency: project.baseCurrency,
    baseMinorUnit: project.baseMinorUnit === undefined ? '' : String(project.baseMinorUnit),
    note: project.note ?? '',
    requirements: project.requirements.map((line) => ({
      id: line.id, productId: line.productId ?? '', productName: line.productName, sku: line.sku ?? '',
      quantity: shown(line.requiredQuantity), unit: line.comparisonUnit,
    })),
    offers: project.supplierIds.map((supplierId) => {
      const quote = project.quotes.find((candidate) => candidate.supplierId === supplierId)
      const blank = emptyOffer(supplierId, project.baseCurrency)
      return {
        ...blank,
        ...(quote === undefined ? {} : {
          quoteId: quote.id, currency: quote.currency, quoteDate: quote.quoteDate ?? '', incoterm: quote.incoterm ?? '',
          paymentTerms: quote.paymentTerms ?? '', leadTime: quote.leadTime ?? '', warranty: quote.warranty ?? '', notes: quote.notes ?? '',
          prices: Object.fromEntries(quote.items.map((item) => [item.requirementId, {
            id: item.id, unitPrice: shown(item.unitPrice), quotedUnit: item.quotedUnit,
            unitsPerQuotedUnit: shown(item.unitsPerQuotedUnit), moq: shown(item.moq),
          }])),
        }),
        costs: project.additionalCosts.filter((cost) => cost.supplierId === supplierId).map((cost) => ({
          ...emptyCost(project.baseCurrency), id: cost.id, kind: cost.kind, category: cost.category, label: cost.label ?? '',
          basis: cost.fixedAmount === undefined ? 'PERCENTAGE' as const : 'FIXED' as const,
          amount: shown(cost.fixedAmount), ...(cost.fixedCurrency === undefined ? {} : { currency: cost.fixedCurrency }),
          rate: shown(cost.percentageRate), ...(cost.percentageBase === undefined ? {} : { base: cost.percentageBase }),
          includeInComparison: cost.includeInComparison, alreadyIncludedInQuote: cost.alreadyIncludedInQuote,
          allocationMethod: cost.allocationMethod,
        })),
      }
    }),
    rates: Object.fromEntries(project.exchangeRates.map((rate) => [rate.fromCurrency, shown(rate.rate)])),
  }
}

/** Every currency the project converts from: used now, or already given a rate. */
export function currenciesToConvert(draft: ProjectDraft): readonly string[] {
  const used = new Set<string>()
  for (const offer of draft.offers) {
    if (Object.values(offer.prices).some((price) => price.unitPrice.trim() !== '')) used.add(offer.currency)
    for (const cost of offer.costs) if (cost.basis === 'FIXED') used.add(cost.currency)
  }
  for (const [currency, rate] of Object.entries(draft.rates)) if (rate.trim() !== '') used.add(currency)
  used.delete(draft.baseCurrency)
  return [...used].sort()
}

/** Re-expresses every typed decimal when the interface language changes under an open form. */
export function relocaliseDraft(draft: ProjectDraft, from: SupportedLocale, to: SupportedLocale): ProjectDraft {
  const move = (text: string): string => {
    const parsed = text.trim() === '' ? undefined : parseDecimalInput(text, from)
    return parsed?.ok ? formatDecimalForInput(parsed.canonical, to) : text
  }
  return {
    ...draft,
    requirements: draft.requirements.map((line) => ({ ...line, quantity: move(line.quantity) })),
    offers: draft.offers.map((offer) => ({
      ...offer,
      prices: Object.fromEntries(Object.entries(offer.prices).map(([id, price]) => [id, {
        ...price, unitPrice: move(price.unitPrice), unitsPerQuotedUnit: move(price.unitsPerQuotedUnit), moq: move(price.moq),
      }])),
      costs: offer.costs.map((cost) => ({ ...cost, amount: move(cost.amount), rate: move(cost.rate) })),
    })),
    rates: Object.fromEntries(Object.entries(draft.rates).map(([currency, rate]) => [currency, move(rate)])),
  }
}

/** Field path → translation key. */
export type DraftErrors = Readonly<Record<string, string>>

export interface DraftReading {
  readonly content: ProjectContent
  readonly errors: DraftErrors
}

export const errorPath = {
  requirement: (id: string, field: 'productName' | 'quantity' | 'unit') => `requirement.${id}.${field}`,
  price: (supplierId: string, requirementId: string, field: 'unitPrice' | 'quotedUnit' | 'unitsPerQuotedUnit' | 'moq') =>
    `price.${supplierId}.${requirementId}.${field}`,
  cost: (id: string, field: 'amount' | 'rate' | 'base') => `cost.${id}.${field}`,
  rate: (currency: string) => `rate.${currency}`,
} as const

export type ProjectSection = 'requirements' | 'quotes' | 'costs'

/** Which tab an error is on, so a failed save can take the user to it. */
export function sectionOfError(path: string): ProjectSection | 'header' {
  if (path.startsWith('requirement.')) return 'requirements'
  if (path.startsWith('price.')) return 'quotes'
  if (path.startsWith('cost.') || path.startsWith('rate.')) return 'costs'
  return 'header'
}

export function readDraft(draft: ProjectDraft, locale: SupportedLocale): DraftReading {
  const errors: Record<string, string> = {}
  const exact = (path: string, text: string, rules: ExactInputRules = {}): string | undefined => {
    const reading = readExact(text, locale, rules)
    if (reading.ok) return reading.value
    errors[path] = reading.messageKey
    return undefined
  }
  const text = (path: string, value: string): string => {
    const trimmed = value.trim()
    if (trimmed === '') errors[path] = 'form.requiredField'
    return trimmed
  }

  const name = text('name', draft.name)
  let baseMinorUnit: number | undefined
  if (!(BUILT_IN_CURRENCIES as readonly string[]).includes(draft.baseCurrency)) {
    if (/^\d{1,2}$/.test(draft.baseMinorUnit.trim()) && Number(draft.baseMinorUnit) <= 8) baseMinorUnit = Number(draft.baseMinorUnit)
    else errors.baseMinorUnit = 'analysis.error.minorUnit'
  }

  const requirements: ProjectRequirement[] = draft.requirements.map((line) => ({
    id: line.id,
    productName: text(errorPath.requirement(line.id, 'productName'), line.productName),
    ...(optionalText(line.sku) === undefined ? {} : { sku: optionalText(line.sku) }),
    ...(line.productId === '' ? {} : { productId: line.productId }),
    requiredQuantity: exact(errorPath.requirement(line.id, 'quantity'), line.quantity, { required: true }) ?? '0',
    comparisonUnit: text(errorPath.requirement(line.id, 'unit'), line.unit),
  }))

  const quotes: ProjectQuote[] = []
  const additionalCosts: ProjectCost[] = []
  for (const offer of draft.offers) {
    const items: ProjectQuoteItem[] = []
    for (const line of draft.requirements) {
      const price = offer.prices[line.id]
      if (price === undefined || price.unitPrice.trim() === '') continue
      const path = (field: 'unitPrice' | 'quotedUnit' | 'unitsPerQuotedUnit' | 'moq') => errorPath.price(offer.supplierId, line.id, field)
      const unitPrice = exact(path('unitPrice'), price.unitPrice, { required: true, allowZero: true })
      const quotedUnit = text(path('quotedUnit'), price.quotedUnit || line.unit)
      // A price per box needs to know what a box holds, or it would be compared
      // as the price of one piece. A piece holds one piece.
      const packed = quotedUnit !== line.unit.trim()
      const pack = exact(path('unitsPerQuotedUnit'), price.unitsPerQuotedUnit, { required: packed })
      if (!packed && pack !== undefined && pack !== '1') errors[path('quotedUnit')] = 'analysis.error.packNeedsUnit'
      const moq = exact(path('moq'), price.moq)
      items.push({
        id: price.id, requirementId: line.id, unitPrice: unitPrice ?? '0', quotedUnit,
        ...(pack === undefined || !packed ? {} : { unitsPerQuotedUnit: pack }), ...(moq === undefined ? {} : { moq }),
      })
    }
    const terms = {
      quoteDate: optionalText(offer.quoteDate), incoterm: optionalText(offer.incoterm), paymentTerms: optionalText(offer.paymentTerms),
      leadTime: optionalText(offer.leadTime), warranty: optionalText(offer.warranty), notes: optionalText(offer.notes),
    }
    const stated = Object.fromEntries(Object.entries(terms).filter(([, value]) => value !== undefined))
    // A supplier with nothing entered has no quote; the comparison then says so
    // instead of showing an empty one.
    if (items.length > 0 || Object.keys(stated).length > 0 || offer.currency !== draft.baseCurrency) {
      quotes.push({ id: offer.quoteId, supplierId: offer.supplierId, currency: offer.currency, ...stated, items })
    }

    for (const cost of offer.costs) {
      const shared = {
        id: cost.id, supplierId: offer.supplierId, kind: cost.kind, category: cost.category,
        ...(optionalText(cost.label) === undefined ? {} : { label: optionalText(cost.label) }),
        includeInComparison: cost.includeInComparison, alreadyIncludedInQuote: cost.alreadyIncludedInQuote, allocationMethod: cost.allocationMethod,
      }
      if (cost.basis === 'FIXED') {
        additionalCosts.push({
          ...shared, fixedAmount: exact(errorPath.cost(cost.id, 'amount'), cost.amount, { required: true, allowZero: true }) ?? '0', fixedCurrency: cost.currency,
        })
      } else {
        const rate = exact(errorPath.cost(cost.id, 'rate'), cost.rate, { required: true, allowZero: true }) ?? '0'
        if (cost.kind === 'DISCOUNT' && Percentage.fromString(rate).exceedsOneHundred()) errors[errorPath.cost(cost.id, 'rate')] = 'analysis.error.discountOverHundred'
        if (!allowedBases(cost.kind, cost.category).includes(cost.base)) errors[errorPath.cost(cost.id, 'base')] = 'analysis.error.percentageBase'
        additionalCosts.push({ ...shared, percentageRate: rate, percentageBase: cost.base })
      }
    }
  }

  const exchangeRates = currenciesToConvert(draft).flatMap((currency) => {
    const rate = exact(errorPath.rate(currency), draft.rates[currency] ?? '')
    return rate === undefined ? [] : [{ fromCurrency: currency, rate }]
  })

  return {
    errors,
    content: {
      name, baseCurrency: draft.baseCurrency, ...(baseMinorUnit === undefined ? {} : { baseMinorUnit }),
      ...(optionalText(draft.note) === undefined ? {} : { note: optionalText(draft.note) }),
      requirements, supplierIds: draft.offers.map((offer) => offer.supplierId), quotes, additionalCosts, exchangeRates,
    },
  }
}
