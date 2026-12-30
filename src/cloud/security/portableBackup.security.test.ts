/**
 * The company backup and its restore, through the REAL gateway and the REAL
 * local stack, with separate sessions.
 *
 * pgTAP proves the content of a restore inside one transaction. Only here can
 * the questions about OTHER people be asked: a write already in flight, a
 * colleague saving during the restore, a screen left open across it.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { COMPANY_TABLES, exportOrganizationBackup, exportRestoreArchive, readCompanyBackup, restoreOrganization } from '../../backup/cloud'
import { CLOUD_SESSION_STORAGE_KEY } from '../client'
import { countRows, freshOrganization, seedRows, signedInGateway, type FreshUser, type RealGateway } from './fixtures'
import { SEED, rest, signIn, sql } from './localStack'

const HOSTILE = '12345678901234567890.0047'
const id = () => crypto.randomUUID()

let org: string
let people: { owner: FreshUser; admin: FreshUser; member: FreshUser }
let owner: RealGateway
let member: RealGateway
const product = id()
const supplier = id()

beforeAll(async () => {
  const company = await freshOrganization('Recovery', ['ADMIN', 'MEMBER'])
  org = company.organizationId
  people = { owner: company.owner, admin: company.members[0]!, member: company.members[1]! }
  owner = await signedInGateway(people.owner.email)
  member = await signedInGateway(people.member.email)
  // Past PostgREST's max_rows, which must not be able to shorten a backup.
  await seedRows('products', org, 1001)
  await owner.gateway.catalog.createProduct(org, { id: product, sku: 'HOSTILE-1', name: 'Hostile precision', stockUnit: 'PIECE', defaultPurchaseUnit: 'BOX', unitsPerPurchaseUnit: HOSTILE })
  await owner.gateway.catalog.createSupplier(org, { id: supplier, displayName: 'Opaque', externalRef: '000120.01-A' })
  await owner.gateway.operations.postMovement(org, { id: id(), productId: product, type: 'OPENING_BALANCE', quantity: '100', occurredOn: '2026-12-01' })
})

describe('the company backup', () => {
  it('names exactly the tables the server exports', async () => {
    const { tables } = await owner.gateway.recovery.exportData(org)
    expect(Object.keys(tables).sort()).toEqual([...COMPANY_TABLES].sort())
  })

  it('holds every row past max_rows, exactly, for an ADMIN too, and nothing secret', async () => {
    const admin = await signedInGateway(people.admin.email)
    const file = await exportOrganizationBackup(admin.gateway, org)
    const { data } = await readCompanyBackup(file.json)
    expect(data.tables.products).toHaveLength(1002)
    expect(data.tables.products!.find((row) => row.id === product)).toMatchObject({ units_per_purchase_unit: HOSTILE })
    expect(data.tables.suppliers).toMatchObject([{ external_ref: '000120.01-A' }])
    expect(data.members.map((row) => row.email).sort()).toEqual([people.owner.email, people.admin.email, people.member.email].sort())
    const session = JSON.parse(admin.storage.getItem(CLOUD_SESSION_STORAGE_KEY)!) as { access_token: string; refresh_token: string }
    for (const secret of [session.access_token, session.refresh_token, 'password', 'sb_secret_', 'service_role', '$2a$', '$2b$']) expect(file.json).not.toContain(secret)
  })

  it('is refused to a MEMBER and to a stranger', async () => {
    await expect(exportOrganizationBackup(member.gateway, org)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const stranger = await signedInGateway((await freshOrganization('Recovery-other')).owner.email)
    await expect(exportOrganizationBackup(stranger.gateway, org)).rejects.toMatchObject({ code: 'NO_MEMBERSHIP' })
    await expect(stranger.gateway.recovery.acquireWriteGate(org)).rejects.toMatchObject({ code: 'NO_MEMBERSHIP' })
    await expect(stranger.gateway.recovery.listArchives(org)).rejects.toMatchObject({ code: 'NO_MEMBERSHIP' })
  })
})

describe('restore, with other people working', () => {
  it('waits for a write in flight, brings everything back, and leaves no way to save over it', async () => {
    const backup = await readCompanyBackup((await exportOrganizationBackup(owner.gateway, org)).json)

    // The company moves on; a colleague has the supplier open at version 2.
    await owner.gateway.operations.postMovement(org, { id: id(), productId: product, type: 'NEGATIVE_ADJUSTMENT', quantity: '40', reason: 'LOSS', occurredOn: '2026-12-02' })
    const open = await member.gateway.catalog.updateSupplier(org, 1, { id: supplier, displayName: 'Renamed' })
    expect(open.version).toBe(2)

    // A writer that has passed the gate and not yet committed.
    const late = id()
    const inFlight = sql(`begin;
      select set_config('request.jwt.claims', '{"sub":"${people.member.userId}","role":"authenticated"}', true);
      set local role authenticated;
      select id from api.create_supplier('${late}', '${org}', 'In flight', '', '');
      select pg_sleep(1.5);
      commit;`)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const outcome = await restoreOrganization(owner.gateway, org, backup, id())
    await inFlight

    expect(outcome).toMatchObject({ kind: 'RESTORED', reopened: true, result: { before: { suppliers: 2, inventory_movements: 2 }, after: { suppliers: 1, inventory_movements: 1, products: 1002 } } })
    // It committed before the replacement, so it is in the archive and not lost.
    expect(await sql(`select count(*) from app_data.suppliers where id = '${late}'`)).toBe('0')
    const archived = await readCompanyBackup((await exportRestoreArchive(owner.gateway, org, (outcome as { result: { archiveId: string } }).result.archiveId)).json)
    expect(archived.data.tables.suppliers!.map((row) => row.display_name).sort()).toEqual(['In flight', 'Renamed'])

    expect(await owner.gateway.operations.readStock(org, product)).toMatchObject({ physical: '100' })
    expect((await owner.gateway.catalog.listProducts(org)).find((row) => row.id === product)?.unitsPerPurchaseUnit?.value).toBe(HOSTILE)
    // The colleague's screen still shows version 2 of something that no longer exists.
    await expect(member.gateway.catalog.updateSupplier(org, open.version, { id: supplier, displayName: 'Stale' })).rejects.toMatchObject({ code: 'STALE_WRITE' })
  })

  it('refuses every save while the gate is closed, keeps reading open, and any OWNER can reopen it', async () => {
    await owner.gateway.recovery.acquireWriteGate(org)
    const second = await signedInGateway(people.owner.email)
    await expect(second.gateway.catalog.createSupplier(org, { id: id(), displayName: 'x' })).rejects.toMatchObject({ code: 'ORGANIZATION_LOCKED' })
    await expect(member.gateway.operations.postMovement(org, { id: id(), productId: product, type: 'POSITIVE_ADJUSTMENT', quantity: '1', reason: 'OTHER', occurredOn: '2026-12-02' }))
      .rejects.toMatchObject({ code: 'ORGANIZATION_LOCKED' })
    expect(await member.gateway.operations.readStock(org, product)).toMatchObject({ physical: '100' })
    expect((await member.gateway.identity.listOrganizations()).find((row) => row.id === org)).toMatchObject({ writeLocked: true, writeLockReason: 'RESTORE' })
    await expect(member.gateway.recovery.releaseWriteGate(org)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await second.gateway.recovery.releaseWriteGate(org)
    await expect(member.gateway.catalog.createSupplier(org, { id: id(), displayName: 'Open again' })).resolves.toMatchObject({ version: 1 })
  })

  it('changes nothing when the file is refused, and reopens', async () => {
    const backup = await readCompanyBackup((await exportOrganizationBackup(owner.gateway, org)).json)
    const suppliers = await countRows('suppliers', org)
    const broken = { ...backup, data: { ...backup.data, tables: { ...backup.data.tables, products: [] } } }
    expect(await restoreOrganization(owner.gateway, org, broken, id())).toMatchObject({ kind: 'UNCHANGED', reopened: true })
    expect(await countRows('suppliers', org)).toBe(suppliers)
    expect(await countRows('products', org)).toBe(1002)
    await expect(member.gateway.catalog.createSupplier(org, { id: id(), displayName: 'Still working' })).resolves.toMatchObject({ version: 1 })
  })

  it('does it once when the answer is lost and the question is asked again', async () => {
    const backup = await readCompanyBackup((await exportOrganizationBackup(owner.gateway, org)).json)
    const requestId = id()
    let lost = false
    owner.afterResponse = (url) => { if (!lost && url.pathname.endsWith('/restore_organization_data')) { lost = true; throw new TypeError('Failed to fetch') } }
    const first = await restoreOrganization(owner.gateway, org, backup, requestId)
    owner.afterResponse = undefined
    expect(first.kind).toBe('UNKNOWN')
    expect(await restoreOrganization(owner.gateway, org, backup, requestId)).toMatchObject({ kind: 'RESTORED', reopened: true })
    expect(await sql(`select count(*) from app_data.admin_events where organization_id = '${org}' and details ->> 'request_id' = '${requestId}'`)).toBe('1')
  })

  it('cannot be reached around: no table grant, and no restore without the gate', async () => {
    const token = await signIn(people.owner.email, SEED.password)
    expect((await rest('restore_archives', { token })).status).toBe(404)
    const direct = await rest('rpc/restore_organization_data', { token, method: 'POST', body: { p_organization_id: org, p_request_id: id(), p_checksum: 'a'.repeat(64), p_tables: {} } })
    expect(direct.status).toBeGreaterThanOrEqual(400)
    expect(await countRows('products', org)).toBe(1002)
  })
})
