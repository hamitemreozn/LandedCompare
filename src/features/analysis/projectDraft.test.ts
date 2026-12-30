import { describe, expect, it } from 'vitest'
import type { ProjectDocument } from '../../cloud'
import { compareProject } from './comparison'
import { currenciesToConvert, draftFromProject, emptyCost, emptyOffer, emptyPrice, readDraft, relocaliseDraft, type ProjectDraft } from './projectDraft'

const NEEDLE = '53000000-0000-4000-8000-000000000001'
const GLOVE = '53000000-0000-4000-8000-000000000002'
const A = '51000000-0000-4000-8000-000000000001'
const B = '51000000-0000-4000-8000-000000000002'

const project: ProjectDocument = {
  id: '50000000-0000-4000-8000-000000000001', organizationId: 'o', active: true, createdAt: '', updatedAt: '', version: 1,
  name: 'Proje', baseCurrency: 'USD', requirementCount: 2, supplierCount: 2, quoteCount: 2,
  requirements: [
    { id: NEEDLE, productName: 'İğne', requiredQuantity: '105', comparisonUnit: 'PIECE' },
    { id: GLOVE, productName: 'Eldiven', requiredQuantity: '10.5', comparisonUnit: 'BOX' },
  ],
  supplierIds: [A, B],
  quotes: [
    { id: 'qa', supplierId: A, currency: 'USD', items: [
      { id: 'a1', requirementId: NEEDLE, unitPrice: '10', quotedUnit: 'BOX', unitsPerQuotedUnit: '50' },
      { id: 'a2', requirementId: GLOVE, unitPrice: '2', quotedUnit: 'BOX' }] },
    { id: 'qb', supplierId: B, currency: 'EUR', quoteDate: '2026-12-01', items: [
      { id: 'b1', requirementId: NEEDLE, unitPrice: '0.1', quotedUnit: 'PIECE', moq: '200' },
      { id: 'b2', requirementId: GLOVE, unitPrice: '1.5', quotedUnit: 'BOX' }] },
  ],
  additionalCosts: [
    { id: 'c1', supplierId: A, kind: 'COST', category: 'FREIGHT', fixedAmount: '9', fixedCurrency: 'USD', includeInComparison: true, alreadyIncludedInQuote: false, allocationMethod: 'BY_MERCHANDISE_VALUE' },
    { id: 'c2', supplierId: B, kind: 'COST', category: 'DUTY', percentageRate: '10', percentageBase: 'MERCHANDISE', includeInComparison: true, alreadyIncludedInQuote: false, allocationMethod: 'BY_MERCHANDISE_VALUE' },
  ],
  exchangeRates: [{ fromCurrency: 'EUR', rate: '1.2' }],
}
const names: Record<string, string> = { [A]: 'Tedarikçi 1', [B]: 'Tedarikçi 2' }

describe('project draft', () => {
  it.each(['tr', 'en'] as const)('round-trips a stored project unchanged in %s', (locale) => {
    const reading = readDraft(draftFromProject(project, locale), locale)
    expect(reading.errors).toEqual({})
    const { name, baseCurrency, requirements, supplierIds, quotes, additionalCosts, exchangeRates } = project
    expect(reading.content).toEqual({ name, baseCurrency, requirements, supplierIds, quotes, additionalCosts, exchangeRates })
  })

  it('keeps the meaning of every typed decimal when the language changes', () => {
    const moved = relocaliseDraft(draftFromProject(project, 'tr'), 'tr', 'en')
    expect(readDraft(moved, 'en').content).toEqual(readDraft(draftFromProject(project, 'en'), 'en').content)
  })

  it('reports each field it cannot read under its own path', () => {
    const draft = draftFromProject(project, 'tr')
    const broken: ProjectDraft = {
      ...draft, name: ' ', requirements: [{ ...draft.requirements[0]!, quantity: 'on' }, draft.requirements[1]!],
      offers: [{ ...draft.offers[0]!, prices: { [NEEDLE]: { ...emptyPrice('PIECE'), unitPrice: '1.500' } }, costs: [{ ...emptyCost('USD'), id: 'x' }] }, draft.offers[1]!],
      rates: { EUR: '0' },
    }
    expect(readDraft(broken, 'tr').errors).toEqual({
      name: 'form.requiredField', [`requirement.${NEEDLE}.quantity`]: 'form.mustBeNumber',
      [`price.${A}.${NEEDLE}.unitPrice`]: 'form.ambiguousSeparator', 'cost.x.amount': 'form.requiredField', 'rate.EUR': 'form.mustBePositive',
    })
  })

  it('never compares a price per box as a price per piece', () => {
    const draft = draftFromProject(project, 'tr')
    const priced = (price: Partial<ReturnType<typeof emptyPrice>>) => readDraft({
      ...draft, offers: [{ ...draft.offers[0]!, prices: { [NEEDLE]: { ...emptyPrice('PIECE'), unitPrice: '10', ...price } } }, draft.offers[1]!],
    }, 'tr')
    expect(priced({ quotedUnit: 'BOX' }).errors).toEqual({ [`price.${A}.${NEEDLE}.unitsPerQuotedUnit`]: 'form.requiredField' })
    expect(priced({ quotedUnit: 'PIECE', unitsPerQuotedUnit: '50' }).errors).toEqual({ [`price.${A}.${NEEDLE}.quotedUnit`]: 'analysis.error.packNeedsUnit' })
    expect(priced({ quotedUnit: 'BOX', unitsPerQuotedUnit: '50' }).errors).toEqual({})
    // "One piece holds one piece" is true, and says nothing.
    expect(priced({ unitsPerQuotedUnit: '1' }).content.quotes[0]!.items[0]).not.toHaveProperty('unitsPerQuotedUnit')
  })

  it('refuses a discount above one hundred per cent and an unstated settlement precision', () => {
    const draft = draftFromProject({ ...project, baseCurrency: 'GBP', exchangeRates: [] }, 'en')
    const changed = { ...draft, offers: [{ ...emptyOffer(A, 'GBP'), costs: [{ ...emptyCost('GBP'), id: 'd', kind: 'DISCOUNT' as const, basis: 'PERCENTAGE' as const, rate: '101' }] }] }
    expect(readDraft(changed, 'en').errors).toEqual({ baseMinorUnit: 'analysis.error.minorUnit', 'cost.d.rate': 'analysis.error.discountOverHundred' })
  })

  it('treats a supplier with nothing entered as having no quote, and an empty price as not quoted', () => {
    const draft = draftFromProject({ ...project, quotes: [], additionalCosts: [], exchangeRates: [] }, 'en')
    expect(readDraft(draft, 'en').content.quotes).toEqual([])
    const zero = { ...draft, offers: [{ ...draft.offers[0]!, prices: { [NEEDLE]: { ...emptyPrice('PIECE'), unitPrice: '0' }, [GLOVE]: emptyPrice('BOX') } }] }
    expect(readDraft(zero, 'en').content.quotes[0]!.items).toHaveLength(1)
  })

  it('asks for a rate only for a currency that is used', () => {
    expect(currenciesToConvert(draftFromProject(project, 'en'))).toEqual(['EUR'])
    expect(currenciesToConvert(draftFromProject({ ...project, baseCurrency: 'EUR', exchangeRates: [] }, 'en'))).toEqual(['USD'])
  })
})

describe('comparison from stored content', () => {
  it('matches a hand-computed result', () => {
    const outcome = compareProject(project, (id) => names[id]!)
    if (outcome.kind !== 'RESULT') throw new Error('expected a result')
    const [second, first] = outcome.result.supplierResults
    // A: ceil(105/50)=3 boxes × 10 + 10.5 × 2 + 9 freight = 60.00
    // B: (200 × 0.1 + 10.5 × 1.5) EUR = 35.75 × 1.2 = 42.90, + 10% duty = 47.19
    expect([first!.supplierId, first!.rank, first!.rankingAmount!.toDecimalString()]).toEqual([B, 1, '47.19'])
    expect([second!.supplierId, second!.rank, second!.rankingAmount!.toDecimalString()]).toEqual([A, 2, '60'])
    expect(second!.differenceFromLowest!.toDecimalString()).toBe('12.81')
  })
  it('names what is missing instead of failing', () => {
    expect(compareProject({ ...project, supplierIds: [], quotes: [], additionalCosts: [] }, String)).toEqual({ kind: 'NOT_COMPARABLE', reason: 'NO_SUPPLIERS' })
    expect(compareProject({ ...project, requirements: [], quotes: [], additionalCosts: [] }, String)).toEqual({ kind: 'NOT_COMPARABLE', reason: 'EMPTY_REQUIREMENTS' })
  })
  it('reports a missing rate against the supplier it affects, and still compares the other', () => {
    const outcome = compareProject({ ...project, exchangeRates: [] }, String)
    if (outcome.kind !== 'RESULT') throw new Error('expected a result')
    const byId = Object.fromEntries(outcome.result.supplierResults.map((entry) => [entry.supplierId, entry]))
    expect(byId[A]!.status).toBe('COMPLETE')
    expect(byId[B]!.status).toBe('INVALID')
    expect(byId[B]!.issues[0]!.message).toMatch(/^MissingExchangeRateError:/)
  })
})
