/**
 * Replacing a company's data with a backup: close, replace, reopen.
 *
 * Each step is its own committed transaction on the server (§16). The answer
 * always says what state the data is in, because "it failed" is not enough
 * for someone who has just pressed this button.
 */
import type { DataGateway, RestoreResult } from '../../cloud'
import { isCloudError } from '../../cloud'
import type { CompanyBackup } from './company'

export type RestoreOutcome =
  /** Replaced. `reopened` is false when writing is still closed and an owner has to open it. */
  | { readonly kind: 'RESTORED'; readonly result: RestoreResult; readonly reopened: boolean }
  /** Nothing was changed. */
  | { readonly kind: 'UNCHANGED'; readonly cause: unknown; readonly reopened: boolean }
  /** The connection was lost before the answer. The same `requestId` asks again without doing it twice. */
  | { readonly kind: 'UNKNOWN'; readonly cause: unknown }

const UNANSWERED = ['OFFLINE', 'SERVER_UNAVAILABLE', 'UNEXPECTED']

export async function restoreOrganization(gateway: DataGateway, organizationId: string, backup: CompanyBackup, requestId: string): Promise<RestoreOutcome> {
  try {
    await gateway.recovery.acquireWriteGate(organizationId)
  } catch (cause) {
    // Nothing destructive has been asked for yet.
    return { kind: 'UNCHANGED', cause, reopened: isCloudError(cause) && !UNANSWERED.includes(cause.code) && cause.code !== 'ORGANIZATION_LOCKED' }
  }
  const reopen = () => gateway.recovery.releaseWriteGate(organizationId).then(() => true, () => false)
  let result: RestoreResult
  try {
    result = await gateway.recovery.restoreData(organizationId, { requestId, checksum: backup.checksum, tables: backup.data.tables })
  } catch (cause) {
    // Leave writing closed while it is unknown whether the data was replaced.
    if (isCloudError(cause) && UNANSWERED.includes(cause.code)) return { kind: 'UNKNOWN', cause }
    return { kind: 'UNCHANGED', cause, reopened: await reopen() }
  }
  return { kind: 'RESTORED', result, reopened: await reopen() }
}
