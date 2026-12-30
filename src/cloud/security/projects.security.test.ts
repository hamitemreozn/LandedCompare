/** Phases 13–15 over real HTTP: exact round trip, isolation between companies, and two people saving at once. */
import { beforeAll, describe, expect, it } from 'vitest'
import type { ProjectContent } from '..'
import { addFreshUser, freshOrganization, signedInGateway, type RealGateway } from './fixtures'
import { sql } from './localStack'

const content = (supplierId: string, name = 'Proje'): ProjectContent => {
  const requirementId = crypto.randomUUID()
  return {
    name, baseCurrency: 'USD',
    requirements: [{ id: requirementId, productName: 'İğne "21G"', requiredQuantity: '12345678901234567890.0047', comparisonUnit: 'PIECE' }],
    supplierIds: [supplierId],
    quotes: [{ id: crypto.randomUUID(), supplierId, currency: 'EUR', quoteDate: '2026-12-01', items: [{ id: crypto.randomUUID(), requirementId, unitPrice: '0.0047', quotedUnit: 'BOX', unitsPerQuotedUnit: '50' }] }],
    additionalCosts: [{ id: crypto.randomUUID(), supplierId, kind: 'COST', category: 'DUTY', percentageRate: '6.5', percentageBase: 'MERCHANDISE', includeInComparison: true, alreadyIncludedInQuote: false, allocationMethod: 'BY_QUANTITY' }],
    exchangeRates: [{ fromCurrency: 'EUR', rate: '1.0843' }],
  }
}

describe('projects over HTTP', () => {
  let organizationId: string
  let member: RealGateway
  let colleague: RealGateway
  let outsider: RealGateway
  const supplierId = crypto.randomUUID()

  beforeAll(async () => {
    const company = await freshOrganization('projects', ['MEMBER'])
    organizationId = company.organizationId
    member = await signedInGateway(company.members[0]!.email)
    colleague = await signedInGateway((await addFreshUser(organizationId, 'projects-colleague', 'MEMBER')).email)
    outsider = await signedInGateway((await freshOrganization('projects-other')).owner.email)
    await member.gateway.catalog.createSupplier(organizationId, { id: supplierId, displayName: 'Tedarikçi' })
  })

  it('stores and returns the whole aggregate with every digit intact', async () => {
    const id = crypto.randomUUID()
    const created = await member.gateway.projects.create(organizationId, { id, name: 'Proje', baseCurrency: 'USD' })
    const wanted = content(supplierId)
    await member.gateway.projects.save(organizationId, id, created.version, wanted)
    const stored = await colleague.gateway.projects.read(organizationId, id)
    expect(stored).toMatchObject(wanted)
    expect(stored.version).toBe(2)
    const [summary] = (await colleague.gateway.projects.list(organizationId)).filter((project) => project.id === id)
    expect(summary).toMatchObject({ requirementCount: 1, supplierCount: 1, quoteCount: 1 })
    expect(summary).not.toHaveProperty('requirements')
  })

  it('lets exactly one of two simultaneous saves win', async () => {
    const id = crypto.randomUUID()
    await member.gateway.projects.create(organizationId, { id, name: 'Yarış', baseCurrency: 'USD' })
    const outcomes = await Promise.allSettled([
      member.gateway.projects.save(organizationId, id, 1, content(supplierId, 'Birinci')),
      colleague.gateway.projects.save(organizationId, id, 1, content(supplierId, 'İkinci')),
    ])
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({ reason: { code: 'STALE_WRITE' } })
    expect(await member.gateway.projects.read(organizationId, id)).toMatchObject({ version: 2, quoteCount: 1 })
  })

  it('shows and grants another company nothing', async () => {
    const id = crypto.randomUUID()
    await member.gateway.projects.create(organizationId, { id, name: 'Gizli', baseCurrency: 'USD' })
    await expect(outsider.gateway.projects.list(organizationId)).rejects.toMatchObject({ code: 'NO_MEMBERSHIP' })
    await expect(outsider.gateway.projects.read(organizationId, id)).rejects.toBeDefined()
    await expect(outsider.gateway.projects.save(organizationId, id, 1, content(supplierId))).rejects.toBeDefined()
    expect(await sql(`select version from app_data.projects where id = '${id}';`)).toBe('1')
  })
})
