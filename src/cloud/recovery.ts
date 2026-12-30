/** Export, restore and the write gate (Phase 21). Authority is the server's; see `20261230140000_restore.sql`. */
import { CloudError } from './errors'

/** One table row as the server wrote it. Numbers are text. */
export type CompanyRow = Readonly<Record<string, unknown>>

export interface CompanyData {
  readonly organization: { readonly id: string; readonly name: string }
  readonly members: readonly CompanyRow[]
  readonly tables: Readonly<Record<string, readonly CompanyRow[]>>
}

export interface RestoreResult {
  readonly archiveId: string
  readonly before: Readonly<Record<string, number>>
  readonly after: Readonly<Record<string, number>>
}

export interface RestoreArchive {
  readonly id: string
  readonly createdAt: string
  readonly createdByName: string | null
  readonly counts: Readonly<Record<string, number>>
}

export interface RecoveryGateway {
  /** The whole company, read in one snapshot. OWNER/ADMIN. */
  exportData(organizationId: string): Promise<CompanyData>
  /** Closes writing for every session, the caller's included. OWNER. */
  acquireWriteGate(organizationId: string): Promise<void>
  releaseWriteGate(organizationId: string): Promise<void>
  /** Replaces everything or changes nothing. Asking again with the same `requestId` returns the first answer. OWNER. */
  restoreData(organizationId: string, input: { requestId: string; checksum: string; tables: CompanyData['tables'] }): Promise<RestoreResult>
  /** What earlier restores replaced, newest first. OWNER. */
  listArchives(organizationId: string): Promise<readonly RestoreArchive[]>
  readArchive(organizationId: string, archiveId: string): Promise<CompanyData>
}

export function createRecoveryGateway(call: (organizationId: string, name: string, parameters: Record<string, unknown>) => Promise<unknown>): RecoveryGateway {
  const rpc = (organizationId: string, name: string, parameters: Record<string, unknown> = {}) => call(organizationId, name, { p_organization_id: organizationId, ...parameters })
  const companyData = (value: unknown): CompanyData => {
    const data = value as CompanyData | null
    if (data === null || typeof data !== 'object' || typeof data.organization?.id !== 'string' || !Array.isArray(data.members) || typeof data.tables !== 'object') {
      throw new CloudError('UNEXPECTED', 'the server did not return the company data')
    }
    return data
  }
  return {
    exportData: async (organizationId) => companyData(await rpc(organizationId, 'export_organization_data')),
    acquireWriteGate: async (organizationId) => { await rpc(organizationId, 'acquire_write_gate') },
    releaseWriteGate: async (organizationId) => { await rpc(organizationId, 'release_write_gate') },
    restoreData: async (organizationId, input) => {
      const result = await rpc(organizationId, 'restore_organization_data', { p_request_id: input.requestId, p_checksum: input.checksum, p_tables: input.tables }) as
        { archive_id: string; before: Record<string, number>; after: Record<string, number> }
      return { archiveId: result.archive_id, before: result.before, after: result.after }
    },
    listArchives: async (organizationId) => await rpc(organizationId, 'list_restore_archives') as readonly RestoreArchive[],
    readArchive: async (organizationId, archiveId) => companyData(await rpc(organizationId, 'read_restore_archive', { p_archive_id: archiveId })),
  }
}
