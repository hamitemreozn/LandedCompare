/**
 * Producing a company backup: complete, or nothing.
 *
 * The server reads every table through one snapshot and answers with one
 * value, so the file is the company at a single instant and no page of it can
 * be missing. The file is then read back through the same reader a restore
 * uses before anyone is handed it.
 */
import type { CompanyData, DataGateway } from '../../cloud'
import { CloudError } from '../../cloud'
import type { DigestProvider } from '../checksum'
import { backupFilename } from '../envelope'
import { readCompanyBackup, writeCompanyBackup, type CompanyCounts } from './company'

export interface CompanyBackupFile {
  /** The exact file contents: canonical JSON, UTF-8. */
  readonly json: string
  readonly filename: string
  readonly counts: CompanyCounts
}

export interface ExportOptions {
  readonly now?: () => string
  readonly digestProvider?: DigestProvider
}

/** OWNER/ADMIN only; the server refuses anyone else. */
export async function exportOrganizationBackup(gateway: DataGateway, organizationId: string, options: ExportOptions = {}): Promise<CompanyBackupFile> {
  return toFile(gateway, await gateway.recovery.exportData(organizationId), 'LandedCompare_OrganizationBackup', options)
}

/** What an earlier restore replaced, as a file that can itself be restored. OWNER only. */
export async function exportRestoreArchive(gateway: DataGateway, organizationId: string, archiveId: string, options: ExportOptions = {}): Promise<CompanyBackupFile> {
  return toFile(gateway, await gateway.recovery.readArchive(organizationId, archiveId), 'LandedCompare_BeforeRestore', options)
}

async function toFile(gateway: DataGateway, data: CompanyData, prefix: string, options: ExportOptions): Promise<CompanyBackupFile> {
  const exportedBy = await gateway.currentUserId()
  if (exportedBy === null) throw new CloudError('SESSION_EXPIRED', 'nobody is signed in')
  const createdAt = (options.now ?? (() => new Date().toISOString()))()
  const json = await writeCompanyBackup(data, { createdAt, exportedBy, digestProvider: options.digestProvider })
  const { counts } = await readCompanyBackup(json, options)
  return { json, counts, filename: backupFilename(createdAt, `${prefix}_${data.organization.id.slice(0, 8)}`) }
}
