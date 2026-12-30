/** The company file: written whole, read strictly, and restored with an honest answer. */
import { describe, expect, it } from 'vitest'
import { CloudError, type CompanyData } from '../../cloud'
import { createMemoryCloudGateway, TEST_ORGANIZATION_ID as ORG, TEST_USER_ID } from '../../test/memoryCloud'
import { COMPANY_TABLES, readCompanyBackup, writeCompanyBackup } from './company'
import { exportOrganizationBackup } from './exportOrganization'
import { buildCloudBackupEnvelope, serialiseCloudBackup } from './format'
import { restoreOrganization } from './restoreOrganization'

const NOW = () => '2026-12-30T10:30:00.000Z'
const product = { id: '52000000-0000-4000-8000-000000000001', organization_id: ORG, sku: 'P', units_per_purchase_unit: '12345678901234567890.0047', active: true, note: null, version: '3' }
const company = (tables: Record<string, object[]> = {}): CompanyData => ({
  organization: { id: ORG, name: 'Test Company' }, members: [{ userId: TEST_USER_ID, role: 'OWNER', version: 1 }],
  tables: { ...Object.fromEntries(COMPANY_TABLES.map((table) => [table, []])), products: [product], ...tables } as CompanyData['tables'],
})
const write = (data = company()) => writeCompanyBackup(data, { createdAt: NOW(), exportedBy: TEST_USER_ID })
const refusal = async (text: string) => readCompanyBackup(text).then(() => 'ACCEPTED', (cause: { code: string }) => cause.code)

describe('the company backup file', () => {
  it('returns exactly what was written, numbers beyond double precision included', async () => {
    const gateway = createMemoryCloudGateway()
    gateway.documents.on('export_organization_data', () => company() as never)
    const file = await exportOrganizationBackup(gateway, ORG, { now: NOW })
    expect(file.filename).toBe('LandedCompare_OrganizationBackup_bbbbbbbb_2026-12-30_1030.json')
    expect(file.counts).toMatchObject({ products: 1, inventory_movements: 0 })
    const read = await readCompanyBackup(file.json)
    expect(read.data).toEqual(company())
    expect(read.sourceOrganizationId).toBe(ORG)
  })

  it('gives equal content an equal checksum', async () => {
    const first = await readCompanyBackup(await write())
    const second = await readCompanyBackup(await writeCompanyBackup(company(), { createdAt: '2027-01-01T00:00:00.000Z', exportedBy: TEST_USER_ID }))
    expect(second.checksum).toBe(first.checksum)
  })

  it('refuses a file that is not whole', async () => {
    const text = await write()
    expect(await refusal('{}')).toBe('BACKUP_NOT_RECOGNISED')
    expect(await refusal(text.slice(0, -20))).toBe('BACKUP_MALFORMED_JSON')
    expect(await refusal(text.replace('"sku":"P"', '"sku":"Q"'))).toBe('BACKUP_CHECKSUM_MISMATCH')
    expect(await refusal(text.replace('"products":1', '"products":2'))).toBe('BACKUP_COUNT_MISMATCH')
    expect(await refusal(text.replace('"counters":[],', ''))).toBe('BACKUP_ENVELOPE_INVALID')
    expect(await refusal(text.replace('"schemaVersion":2', '"schemaVersion":3'))).toBe('BACKUP_SCHEMA_TOO_NEW')
    expect(await refusal(await write(company({ memberships: [] })))).toBe('BACKUP_ENVELOPE_INVALID')
    expect(await refusal(await write(company({ products: [{ ...product, units_per_purchase_unit: 1.5 }] })))).toBe('BACKUP_RECORD_INVALID')
  })

  it('still reads a Phase 12 file, with the tables it never knew left empty', async () => {
    const stamps = { organizationId: ORG, active: true, createdAt: NOW(), updatedAt: NOW(), version: 2 }
    const envelope = await buildCloudBackupEnvelope({
      createdAt: NOW(), exportedBy: TEST_USER_ID,
      data: {
        organization: { id: ORG, name: 'Test Company', version: 1, updatedAt: NOW() }, members: [], suppliers: [],
        customerStatuses: [{ id: '30000000-0000-4000-8000-000000000001', ...stamps, code: 'A', sortOrder: 5 }],
        customers: [{ id: '20000000-0000-4000-8000-000000000001', ...stamps, displayName: 'M', externalRef: '000120', customerStatusId: '30000000-0000-4000-8000-000000000001' }],
        products: [{ id: product.id, ...stamps, sku: 'P', name: 'Ürün', stockUnit: 'PIECE', defaultPurchaseUnit: 'BOX', unitsPerPurchaseUnit: { value: '1.20' } }],
      },
    })
    const { data, counts } = await readCompanyBackup(serialiseCloudBackup(envelope))
    expect(data.tables.products).toEqual([{ id: product.id, organization_id: ORG, active: true, created_at: NOW(), updated_at: NOW(), version: '2', sku: 'P', name: 'Ürün', stock_unit: 'PIECE', default_purchase_unit: 'BOX', units_per_purchase_unit: '1.20' }])
    expect(data.tables.customers![0]).toMatchObject({ external_ref: '000120', customer_status_id: '30000000-0000-4000-8000-000000000001' })
    expect(data.tables.customer_statuses![0]).toMatchObject({ sort_order: '5' })
    expect(counts.purchase_orders).toBe(0)
  })
})

describe('restoring', () => {
  const answer = { archive_id: 'a', before: { products: 2 }, after: { products: 1 } }
  async function attempt(prepare: (on: ReturnType<typeof createMemoryCloudGateway>['documents']['on']) => void) {
    const gateway = createMemoryCloudGateway()
    gateway.documents.on('acquire_write_gate', () => true as never)
    gateway.documents.on('release_write_gate', () => true as never)
    gateway.documents.on('restore_organization_data', () => answer as never)
    prepare(gateway.documents.on)
    const outcome = await restoreOrganization(gateway, ORG, await readCompanyBackup(await write()), '99999999-9999-4999-8999-999999999999')
    return { outcome, calls: gateway.documents.calls.map((call) => call.name) }
  }

  it('closes, replaces and reopens, in that order', async () => {
    const { outcome, calls } = await attempt(() => {})
    expect(outcome).toMatchObject({ kind: 'RESTORED', reopened: true, result: { after: { products: 1 } } })
    expect(calls).toEqual(['acquire_write_gate', 'restore_organization_data', 'release_write_gate'])
  })
  it('reports a refused file as unchanged, and reopens', async () => {
    const { outcome, calls } = await attempt((on) => on('restore_organization_data', () => { throw new CloudError('RECORD_INVALID', 'no') }))
    expect(outcome).toMatchObject({ kind: 'UNCHANGED', reopened: true, cause: { code: 'RECORD_INVALID' } })
    expect(calls).toContain('release_write_gate')
  })
  it('does not claim to know after a lost answer, and keeps writing closed until it does', async () => {
    const { outcome, calls } = await attempt((on) => on('restore_organization_data', () => { throw new CloudError('SERVER_UNAVAILABLE', 'lost') }))
    expect(outcome.kind).toBe('UNKNOWN')
    expect(calls).not.toContain('release_write_gate')
  })
  it('says the data is restored even when reopening failed', async () => {
    const { outcome } = await attempt((on) => on('release_write_gate', () => { throw new CloudError('OFFLINE', 'lost') }))
    expect(outcome).toMatchObject({ kind: 'RESTORED', reopened: false })
  })
  it('asks for nothing destructive without the gate', async () => {
    const { outcome, calls } = await attempt((on) => on('acquire_write_gate', () => { throw new CloudError('ORGANIZATION_LOCKED', 'held') }))
    expect(outcome).toMatchObject({ kind: 'UNCHANGED', reopened: false })
    expect(calls).toEqual(['acquire_write_gate'])
  })
})
