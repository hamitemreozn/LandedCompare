/**
 * Company backup and restore (Phase 21).
 *
 * A restore replaces everything the company has, so the screen shows what
 * would be lost beside what would come back, asks for the company's name
 * rather than a click, and afterwards says exactly which of three things
 * happened: replaced, unchanged, or not known.
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppRuntime } from '../../app/runtime'
import { isBackupError } from '../../backup'
import {
  countTables, exportOrganizationBackup, exportRestoreArchive, readCompanyBackup, restoreOrganization,
  type CompanyBackup, type CompanyBackupFile, type CompanyCounts, type RestoreOutcome,
} from '../../backup/cloud'
import { downloadBackup } from '../../backup/download'
import type { SupportedLocale } from '../../i18n'
import { formatInstant } from '../../i18n/format'
import { Banner } from '../../ui/Feedback'
import { TextField } from '../../ui/Field'
import { FailureBanner } from '../shared/DocumentParts'
import { useAction, useLoaded } from '../shared/useDocuments'

/** The tables a person would recognise; their child rows are counted in the total only. */
const SHOWN = [
  'products', 'suppliers', 'customers', 'customer_statuses', 'projects', 'quotes', 'purchase_orders', 'inbound_shipments', 'warehouse_receipts',
  'inventory_reservations', 'outbound_shipments', 'inventory_movements',
] as const
const total = (counts: CompanyCounts) => Object.values(counts).reduce((sum, count) => sum + count, 0)

export function BackupCard() {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [done, setDone] = useState<CompanyBackupFile>()
  const action = useAction()
  const exportNow = () => action.run(async () => {
    setDone(undefined)
    const file = await exportOrganizationBackup(gateway, organization.id)
    downloadBackup(file)
    setDone(file)
  })
  return (
    <section className="card">
      <div className="card__header"><h2 className="card__title">{t('recovery.title')}</h2></div>
      <div className="card__body">
        <p>{t('recovery.body')}</p>
        <p className="text-muted">{t('recovery.scope')}</p>
        <FailureBanner failure={action.failure} title={t('recovery.failed')} />
        {done === undefined ? null : <Banner tone="info" label={t('common.status')}>{t('recovery.done', { filename: done.filename, count: total(done.counts) })}</Banner>}
      </div>
      <div className="form-actions"><button type="button" className="button button--primary" disabled={action.busy} onClick={exportNow}>{t(action.busy ? 'recovery.exporting' : 'recovery.export')}</button></div>
    </section>
  )
}

/** The way out when a restore was interrupted: shown to everyone, usable by an owner. */
export function WriteGateCard({ owner }: { readonly owner: boolean }) {
  const { t } = useTranslation()
  const { gateway, organization, revalidate } = useAppRuntime()
  const action = useAction()
  return (
    <section className="card">
      <div className="card__header"><h2 className="card__title">{t('recovery.lock.title')}</h2></div>
      <div className="card__body">
        <p>{t('recovery.lock.body')}</p>
        <FailureBanner failure={action.failure} />
        {owner ? null : <p className="text-muted">{t('recovery.lock.ownerOnly')}</p>}
      </div>
      {owner ? (
        <div className="form-actions"><button type="button" className="button button--primary" disabled={action.busy}
          onClick={() => action.run(async () => { await gateway.recovery.releaseWriteGate(organization.id); revalidate() })}>{t('recovery.lock.release')}</button></div>
      ) : null}
    </section>
  )
}

type Chosen =
  | { readonly kind: 'READING' }
  | { readonly kind: 'INVALID'; readonly reason: 'NOT_A_BACKUP' | 'TOO_NEW' | 'DAMAGED' }
  | { readonly kind: 'READY'; readonly backup: CompanyBackup; readonly now: CompanyCounts; readonly requestId: string }

function invalidReason(cause: unknown): 'NOT_A_BACKUP' | 'TOO_NEW' | 'DAMAGED' | undefined {
  if (!isBackupError(cause)) return undefined
  if (cause.code === 'BACKUP_SCHEMA_TOO_NEW') return 'TOO_NEW'
  return ['BACKUP_NOT_RECOGNISED', 'BACKUP_FORMAT_UNSUPPORTED', 'BACKUP_MALFORMED_JSON'].includes(cause.code) ? 'NOT_A_BACKUP' : 'DAMAGED'
}

/** In place of the restore, for an administrator: that it exists, and who can do it. */
export function RestoreOwnerOnlyCard({ owners }: { readonly owners: readonly string[] }) {
  const { t } = useTranslation()
  return (
    <section className="card">
      <div className="card__header"><h2 className="card__title">{t('recovery.restore.title')}</h2></div>
      <div className="card__body">
        <p>{t('recovery.restore.ownerOnly')}</p>
        {owners.length === 0 ? null : <p className="text-muted">{t('recovery.restore.owners', { names: owners.join(', ') })}</p>}
      </div>
    </section>
  )
}

export function RestoreCard({ locale }: { readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [chosen, setChosen] = useState<Chosen>()
  const [typed, setTyped] = useState('')
  const [outcome, setOutcome] = useState<RestoreOutcome>()
  const input = useRef<HTMLInputElement>(null)
  const turn = useRef(0)
  const action = useAction()
  const loadArchives = useCallback(() => gateway.recovery.listArchives(organization.id), [gateway, organization.id])
  const archives = useLoaded(loadArchives)

  const choose = (file: File | undefined) => {
    const mine = (turn.current += 1)
    setOutcome(undefined)
    setTyped('')
    setChosen(file === undefined ? undefined : { kind: 'READING' })
    if (file === undefined) return
    action.run(async () => {
      let next: Chosen | undefined
      try {
        const backup = await readCompanyBackup(await file.text())
        const now = countTables((await gateway.recovery.exportData(organization.id)).tables)
        next = { kind: 'READY', backup, now, requestId: crypto.randomUUID() }
      } catch (cause) {
        const reason = invalidReason(cause)
        if (reason === undefined) { setChosen(undefined); throw cause }
        next = { kind: 'INVALID', reason }
      }
      // A second file chosen meanwhile wins.
      if (turn.current === mine) setChosen(next)
    })
  }
  const restore = (ready: Extract<Chosen, { kind: 'READY' }>) => action.run(async () => {
    const result = await restoreOrganization(gateway, organization.id, ready.backup, ready.requestId)
    setOutcome(result)
    if (result.kind === 'UNKNOWN') return
    setChosen(undefined)
    setTyped('')
    if (input.current !== null) input.current.value = ''
    archives.reload()
  })
  const ready = chosen?.kind === 'READY' ? chosen : undefined

  return (
    <>
      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('recovery.restore.title')}</h2></div>
        <div className="card__body">
          <p>{t('recovery.restore.body')}</p>
          <FailureBanner failure={action.failure} />
          {outcome?.kind === 'RESTORED' ? <Banner tone="info" label={t('common.status')}>{t('recovery.restore.restored', { count: total(outcome.result.after) })}</Banner> : null}
          {outcome?.kind === 'UNCHANGED' ? <FailureBanner failure={outcome.cause} title={t('recovery.restore.unchanged')} /> : null}
          {outcome?.kind === 'UNKNOWN' ? <Banner tone="warning" label={t('common.warning')}>{t('recovery.restore.unknown')}</Banner> : null}
          {outcome !== undefined && outcome.kind !== 'UNKNOWN' && !outcome.reopened ? <Banner tone="warning" label={t('common.warning')}>{t('recovery.restore.stillClosed')}</Banner> : null}
          <div className="field">
            <label className="field__label" htmlFor="restore-file">{t('recovery.restore.file')}</label>
            <input ref={input} id="restore-file" className="input" type="file" accept="application/json,.json" disabled={action.busy} onChange={(event) => choose(event.target.files?.[0])} />
          </div>
          {chosen?.kind === 'READING' ? <p role="status">{t('recovery.restore.reading')}</p> : null}
          {chosen?.kind === 'INVALID' ? <Banner tone="danger" label={t('recovery.restore.invalid')}>{t(`recovery.restore.invalidReasons.${chosen.reason}`)}</Banner> : null}
          {ready === undefined ? null : (
            <>
              <p>{t('recovery.restore.from', { date: formatInstant(ready.backup.createdAt, locale), name: ready.backup.data.organization.name })}</p>
              {ready.backup.sourceOrganizationId === organization.id ? null : <Banner tone="danger" label={t('common.warning')}>{t('recovery.restore.otherCompany', { name: organization.name })}</Banner>}
            </>
          )}
        </div>
        {ready === undefined ? null : (
          <>
            <div className="table-wrap"><table className="table">
              <caption className="visually-hidden">{t('recovery.restore.title')}</caption>
              <thead><tr><th scope="col">{t('recovery.restore.record')}</th><th scope="col" className="num">{t('recovery.restore.now')}</th><th scope="col" className="num">{t('recovery.restore.inFile')}</th></tr></thead>
              <tbody>{SHOWN.map((table) => {
                const [now, file] = [ready.now[table] ?? 0, ready.backup.counts[table] ?? 0]
                return <tr key={table}><th scope="row">{t(`recovery.tables.${table}`)}</th><td className="num">{now}</td><td className="num">{file < now ? <strong className="text-danger">{file}</strong> : file}</td></tr>
              })}</tbody>
            </table></div>
            <div className="card__body">
              <p className="text-sm text-muted">{t('recovery.restore.archiveNote')}</p>
              <p className="text-sm text-muted">{t('recovery.restore.lockNote')}</p>
              <TextField label={t('recovery.restore.confirm', { name: organization.name })} value={typed} onChange={setTyped} />
            </div>
            <div className="form-actions"><button type="button" className="button button--danger" disabled={action.busy || typed.trim() !== organization.name.trim()} onClick={() => restore(ready)}>
              {t(action.busy ? 'recovery.restore.running' : outcome?.kind === 'UNKNOWN' ? 'recovery.restore.askAgain' : 'recovery.restore.go')}</button></div>
          </>
        )}
      </section>
      {outcome !== undefined && outcome.kind !== 'UNKNOWN' && !outcome.reopened ? <WriteGateCard owner /> : null}
      <FailureBanner failure={archives.failure} onRetry={archives.reload} />
      {archives.data === undefined || archives.data.length === 0 ? null : (
        <section className="card">
          <div className="card__header"><h2 className="card__title">{t('recovery.archives.title')}</h2></div>
          <div className="table-wrap"><table className="table">
            <caption className="visually-hidden">{t('recovery.archives.title')}</caption>
            <thead><tr><th scope="col">{t('recovery.archives.taken')}</th><th scope="col">{t('recovery.archives.by')}</th><th scope="col" className="num">{t('recovery.archives.records')}</th><th scope="col">{t('common.actions')}</th></tr></thead>
            <tbody>{archives.data.map((archive) => (
              <tr key={archive.id}>
                <td>{formatInstant(archive.createdAt, locale)}</td><td>{archive.createdByName ?? '—'}</td><td className="num">{total(archive.counts)}</td>
                <td><button type="button" className="button button--small" disabled={action.busy} onClick={() => action.run(async () => downloadBackup(await exportRestoreArchive(gateway, organization.id, archive.id)))}>{t('recovery.archives.download')}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
    </>
  )
}
