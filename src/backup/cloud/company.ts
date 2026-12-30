/**
 * The whole company in one file (Phase 21): payload version 2 of the
 * organisation backup.
 *
 * Version 1 described five lists, record by record. Version 2 carries every
 * business table as the server's own rows, read in one snapshot, with every
 * number as text. The rows are not interpreted here: PostgreSQL wrote them,
 * and on restore PostgreSQL checks them again — types, rules, references —
 * before it accepts any. What this module proves is that the file is whole:
 * recognised, complete, counted and unaltered.
 *
 * A version 1 file still reads. It is turned into version 2 with the tables
 * it never knew left empty, which the restore preview shows as such.
 */
import { APP_VERSION } from '../../persistence/schema'
import type { CompanyData, CompanyRow } from '../../cloud'
import { canonicalize } from '../canonicalJson'
import { CHECKSUM_ALGORITHM, sha256Hex, type DigestProvider } from '../checksum'
import { BackupError } from '../errors'
import { MAX_RECORDS_PER_STORE } from '../limits'
import {
  CLOUD_BACKUP_FORMAT_VERSION, CLOUD_BACKUP_KIND, CLOUD_BACKUP_MAGIC, CLOUD_INTEGRITY_SCOPE,
  envelopeFailure, exactKeys, isNonNegativeInteger, isObject, openCloudBackup, parseCloudBackup, readChecksum, readHeader, verifyChecksum,
  type ParsedCloudBackup,
} from './format'

export const COMPANY_BACKUP_SCHEMA_VERSION = 2
/** The newest migration whose tables this build's backup carries. */
export const COMPANY_SCHEMA_MIGRATION = '20261230140000'

/** Every business table. The server's `portable_tables()` is the authority; the HTTP suite compares the two. */
export const COMPANY_TABLES = [
  'customer_statuses', 'customers', 'suppliers', 'products',
  'projects', 'project_suppliers', 'requirement_items', 'quotes', 'quote_items', 'additional_costs', 'exchange_rates',
  'purchase_orders', 'purchase_order_lines', 'inbound_shipments', 'inbound_shipment_lines', 'warehouse_receipts', 'warehouse_receipt_lines',
  'inventory_reservations', 'outbound_shipments', 'outbound_shipment_lines', 'inventory_movements', 'counters',
] as const
export type CompanyTable = (typeof COMPANY_TABLES)[number]
export type CompanyCounts = Readonly<Record<string, number>>

export interface CompanyBackup {
  readonly createdAt: string
  readonly sourceOrganizationId: string
  readonly checksum: string
  readonly counts: CompanyCounts
  readonly data: CompanyData
}

export const countTables = (tables: CompanyData['tables']): CompanyCounts =>
  Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length]))

/** The file's exact text: canonical JSON, so equal content gives equal bytes. */
export async function writeCompanyBackup(data: CompanyData, options: {
  readonly createdAt: string
  readonly exportedBy: string
  readonly appVersion?: string
  readonly digestProvider?: DigestProvider
}): Promise<string> {
  return canonicalize({
    magic: CLOUD_BACKUP_MAGIC, backupFormatVersion: CLOUD_BACKUP_FORMAT_VERSION, kind: CLOUD_BACKUP_KIND, schemaVersion: COMPANY_BACKUP_SCHEMA_VERSION,
    compatibility: { cloudSchemaMigration: COMPANY_SCHEMA_MIGRATION }, appVersion: options.appVersion ?? APP_VERSION, createdAt: options.createdAt,
    source: { organizationId: data.organization.id, exportedBy: options.exportedBy }, entityCounts: countTables(data.tables),
    integrity: { algorithm: CHECKSUM_ALGORITHM, scope: CLOUD_INTEGRITY_SCOPE, value: await sha256Hex(canonicalize(data, 'data'), options.digestProvider) },
    data,
  }, 'backup')
}

/** Reads a company backup of any version this build knows, or refuses it with a specific code. Nothing is repaired. */
export async function readCompanyBackup(text: string, options: { readonly digestProvider?: DigestProvider } = {}): Promise<CompanyBackup> {
  const { value, schemaVersion } = openCloudBackup(text, [1, COMPANY_BACKUP_SCHEMA_VERSION])
  if (schemaVersion === 1) return fromVersion1(await parseCloudBackup(value, options))

  const header = readHeader(value)
  const checksum = readChecksum(value)
  const { data, entityCounts } = value
  if (!isObject(data) || exactKeys(data, ['organization', 'members', 'tables']) !== undefined) throw envelopeFailure('data must hold organization, members and tables')
  const { organization, members, tables } = data
  if (!isObject(organization) || exactKeys(organization, ['id', 'name']) !== undefined || organization.id !== header.source.organizationId || typeof organization.name !== 'string') {
    throw envelopeFailure('data.organization must be the source organisation')
  }
  if (!Array.isArray(members) || !members.every(isObject)) throw envelopeFailure('data.members must be a list')
  if (!isObject(tables) || !isObject(entityCounts)) throw envelopeFailure('data.tables and entityCounts must be objects')
  const unknown = exactKeys(tables, COMPANY_TABLES) ?? exactKeys(entityCounts, COMPANY_TABLES)
  if (unknown !== undefined) throw envelopeFailure('the file names a table this build does not know', { section: unknown })
  for (const table of COMPANY_TABLES) {
    const rows = tables[table]
    const declared = entityCounts[table]
    if (!Array.isArray(rows)) throw envelopeFailure('data must contain every table', { section: table })
    if (rows.length > MAX_RECORDS_PER_STORE) throw new BackupError('BACKUP_TOO_LARGE', 'A table exceeds the supported record count', { details: { section: table, count: rows.length } })
    if (!isNonNegativeInteger(declared)) throw envelopeFailure('entityCounts must list every table', { section: table })
    if (declared !== rows.length) {
      throw new BackupError('BACKUP_COUNT_MISMATCH', `The backup declares ${declared} ${table} but carries ${rows.length}`, { details: { store: table, declared, actual: rows.length } })
    }
  }
  await verifyChecksum(data, checksum, options.digestProvider)
  COMPANY_TABLES.forEach((table) => (tables[table] as unknown[]).forEach((row, index) => {
    // A JSON number would mean something rounded a decimal on the way into this file.
    const bad = isObject(row) ? Object.entries(row).find(([, field]) => typeof field === 'number') : ['$']
    if (bad !== undefined) throw new BackupError('BACKUP_RECORD_INVALID', `${table}[${index}].${bad[0]} is not exact text`, { details: { section: table, index, field: bad[0] } })
  }))
  return { createdAt: header.createdAt, sourceOrganizationId: header.source.organizationId, checksum, counts: countTables(tables as CompanyData['tables']), data: data as unknown as CompanyData }
}

function fromVersion1({ manifest, data }: ParsedCloudBackup): CompanyBackup {
  const row = (record: object): CompanyRow => Object.fromEntries(Object.entries(record).map(([key, value]) => {
    const column = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
    return [column, isObject(value) ? value.value as string : typeof value === 'number' ? String(value) : value as string | boolean]
  }))
  const known: Partial<Record<CompanyTable, readonly CompanyRow[]>> = {
    customer_statuses: data.customerStatuses.map(row), customers: data.customers.map(row), suppliers: data.suppliers.map(row), products: data.products.map(row),
  }
  const tables = Object.fromEntries(COMPANY_TABLES.map((table) => [table, known[table] ?? []]))
  return {
    createdAt: manifest.createdAt, sourceOrganizationId: manifest.source.organizationId, checksum: manifest.integrity.value, counts: countTables(tables),
    data: { organization: { id: data.organization.id, name: data.organization.name }, members: data.members as unknown as CompanyData['members'], tables },
  }
}
