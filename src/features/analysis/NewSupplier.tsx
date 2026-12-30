/** Adds a company that is not in the records yet, without leaving the project and what was typed into it. */
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppRuntime } from '../../app/runtime'
import type { SupplierRecord } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { TextField } from '../../ui/Field'
import { createSupplierRecord, EMPTY_SUPPLIER_DRAFT } from '../parties/partyService'
import { FailureBanner } from '../shared/DocumentParts'
import { useAction } from '../shared/useDocuments'

export function NewSupplier({ suppliers, used, locale, onChosen, onCancel }: {
  readonly suppliers: readonly SupplierRecord[]
  /** The suppliers that already have a quote here. */
  readonly used: readonly string[]
  readonly locale: SupportedLocale
  readonly onChosen: (supplier: SupplierRecord, created: boolean) => void
  readonly onCancel: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  // One id per form: a repeated save whose answer was lost cannot create the supplier twice.
  const [id] = useState(() => crypto.randomUUID())
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const action = useAction()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const plain = (text: string) => text.trim().toLocaleLowerCase(locale)
    if (plain(name) === '') return setError(t('form.requiredField'))
    // The same company under the same name is one record, not two.
    const known = suppliers.filter((supplier) => plain(supplier.displayName) === plain(name))
    const free = known.find((supplier) => supplier.active && !used.includes(supplier.id))
    if (free !== undefined) return onChosen(free, false)
    if (known.length > 0) return setError(t(known.some((supplier) => used.includes(supplier.id)) ? 'analysis.offer.alreadyHere' : 'analysis.offer.supplierInactive'))
    action.run(async () => onChosen(await createSupplierRecord(gateway, organization.id, { ...EMPTY_SUPPLIER_DRAFT, displayName: name }, { generateId: () => id }), true))
  }

  return (
    <form className="card__body" noValidate onSubmit={submit}>
      <FailureBanner failure={action.failure} title={t('form.saveFailed')} />
      <div className="form-grid">
        <TextField label={t('analysis.offer.newSupplierName')} required autoFocus value={name} error={error} onChange={(value) => { setName(value); setError(undefined) }} />
      </div>
      <div className="row">
        <button type="submit" className="button button--small button--primary" disabled={action.busy || organizationLocked}>{action.busy ? t('common.saving') : t('analysis.offer.newSupplierAdd')}</button>
        <button type="button" className="button button--small button--ghost" disabled={action.busy} onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  )
}
