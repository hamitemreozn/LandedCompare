import { useCallback, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { Reservation } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { SelectField, TextField } from '../../ui/Field'
import { KeepDraft } from '../shared/KeepDraft'
import { formatDecimalForInput } from '../shared/decimalInput'
import { DocumentList, StatusTag } from '../shared/DocumentList'
import { FailureBanner, MissingRecord, ProductInput } from '../shared/DocumentParts'
import { formatDate, formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { PageHeading } from '../shared/MasterDataPage'
import { optionalText } from '../shared/masterData'
import { productLabel } from '../shared/productLabel'
import { unitLabel } from '../shared/units'
import { ConfirmButton } from '../shared/ConfirmButton'
import { useAction, useLoaded } from '../shared/useDocuments'

const STATUSES = ['ACTIVE', 'FULFILLED', 'CLOSED', 'CANCELLED'] as const
/** Fully dispatched is still ACTIVE on the server, but nobody has anything left to do about it. */
const shownStatus = (row: Reservation) => (row.status === 'ACTIVE' && row.remainingQuantity === '0' ? 'FULFILLED' : row.status)
const OPEN = ['ACTIVE'] as const

export function ReservationsScreen({ locale, creating, recordId }: { readonly locale: SupportedLocale; readonly creating: boolean; readonly recordId?: string }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const load = useCallback(() => gateway.operations.listReservations(organization.id), [gateway, organization.id])
  const list = useLoaded(load)
  const action = useAction()
  const blocked = action.busy || organizationLocked

  // Nothing dispatched yet: the promise is called off. Otherwise what is left of it is.
  const close = (row: Reservation) => action.run(async () => {
    await gateway.operations.setReservationStatus(organization.id, row.id, row.version, row.dispatchedQuantity === '0' ? 'CANCELLED' : 'CLOSED')
    list.reload()
  })
  const prepare = (row: Reservation) => action.run(async () => {
    const shipment = await gateway.operations.createOutboundShipment(organization.id, crypto.randomUUID(), { customerId: row.customerId, plannedDispatchDate: row.expectedDispatchDate },
      [{ id: crypto.randomUUID(), productId: row.productId, quantity: row.remainingQuantity, reservationId: row.id }])
    navigateTo(hrefFor('outbound', shipment.id))
  })

  const existing = recordId === undefined ? undefined : list.data?.find((row) => row.id === recordId)
  if (recordId !== undefined && existing === undefined) {
    return <MissingRecord title={t('operations.reservation.title')} href={hrefFor('reservations')} loading={list.data === undefined && list.failure === undefined} failure={list.failure} onRetry={list.reload} />
  }
  if (creating || existing !== undefined) {
    const done = () => { navigateTo(hrefFor('reservations')); list.reload() }
    return (
      <div className="page">
        <PageHeading title={t(existing === undefined ? 'operations.reservation.new' : 'operations.reservation.edit')} subtitle={t('operations.reservation.subtitle')} back={{ href: hrefFor('reservations'), label: t('operations.common.backToList') }} />
        <ReservationForm key={existing === undefined ? 'new' : `${existing.id}:${existing.version}`} existing={existing} locale={locale} onCancel={() => navigateTo(hrefFor('reservations'))} onDone={done} onReload={list.reload} />
      </div>
    )
  }

  return (
    <DocumentList<Reservation>
      title={t('operations.reservation.title')} subtitle={t('operations.reservation.subtitle')} emptyTitle={t('operations.reservation.empty')} emptyBody={t('operations.reservation.emptyBody')} list={list} locale={locale}
      notice={<FailureBanner failure={action.failure} onReload={list.reload} />}
      action={<button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => navigateTo(hrefForNew('reservations'))}>{t('operations.reservation.new')}</button>}
      searchFields={(row) => [row.customerName, row.sku, row.productName, row.reference]}
      statuses={STATUSES} openStatuses={OPEN} statusOf={shownStatus} statusLabel={(status) => t(status === 'FULFILLED' ? 'operations.reservation.states.FULFILLED' : `operations.reservation.statuses.${status}`)}
      columns={[
        { header: t('operations.reservation.customer'), cell: (row) => <><span className="table__primary">{row.customerName}</span>{row.reference === undefined ? null : <span className="table__secondary">{row.reference}</span>}</> },
        { header: t('operations.common.product'), cell: (row) => <><a href={hrefFor('inventory', row.productId)}>{row.productName}</a><span className="table__secondary">{row.sku}</span></> },
        { header: t('operations.reservation.quantity'), numeric: true, cell: (row) => `${formatExact(row.quantity, locale)} ${unitLabel(row.stockUnit, t)}` },
        { header: t('operations.reservation.remaining'), numeric: true, cell: (row) => <><strong>{formatExact(row.remainingQuantity, locale)}</strong>{row.dispatchedQuantity === '0' ? null : <span className="table__secondary">{t('operations.reservation.dispatched')}: {formatExact(row.dispatchedQuantity, locale)}</span>}</> },
        { header: t('operations.reservation.expectedDispatchDate'), cell: (row) => formatDate(row.expectedDispatchDate, locale) },
        { header: t('operations.common.status'), cell: (row) => <StatusTag status={shownStatus(row)} label={row.status === 'ACTIVE' ? t(`operations.reservation.states.${row.fulfilmentState}`) : t(`operations.reservation.statuses.${row.status}`)} /> },
        { header: t('common.actions'), cell: (row) => (row.status !== 'ACTIVE' ? null : (
          <div className="table__actions">
            {row.remainingQuantity === '0' ? null : <button type="button" className="button button--small" disabled={blocked} onClick={() => prepare(row)}>{t('operations.reservation.dispatch')}</button>}
            <button type="button" className="button button--small button--ghost" disabled={blocked} onClick={() => navigateTo(hrefFor('reservations', row.id))}>{t('common.edit')}</button>
            <ConfirmButton small label={t('operations.reservation.close')} title={t('operations.reservation.closeTitle')} body={t('operations.reservation.closeBody')} disabled={blocked} onConfirm={() => close(row)} />
          </div>
        )) },
      ]}
    />
  )
}

function ReservationForm({ existing, locale, onDone, onCancel, onReload }: {
  readonly existing?: Reservation
  readonly locale: SupportedLocale
  readonly onDone: () => void
  /** Reads the stored reservation again after someone else changed it. */
  readonly onReload: () => void
  readonly onCancel: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [id] = useState(() => existing?.id ?? crypto.randomUUID())
  const [productId, setProductId] = useState(existing?.productId ?? '')
  const [text, setText] = useState(existing === undefined ? '' : `${existing.sku} — ${existing.productName}`)
  const [customerId, setCustomerId] = useState(existing?.customerId ?? '')
  const [quantity, setQuantity] = useState(existing === undefined ? '' : formatDecimalForInput(existing.quantity, locale))
  const [reference, setReference] = useState(existing?.reference ?? '')
  const [date, setDate] = useState(existing?.expectedDispatchDate ?? '')
  const [note, setNote] = useState(existing?.note ?? '')
  const [attempted, setAttempted] = useState(false)
  const action = useAction()
  const load = useCallback(async () => {
    const [products, customers, stock] = await Promise.all([gateway.catalog.listProducts(organization.id), gateway.catalog.listCustomers(organization.id), gateway.operations.listStock(organization.id)])
    return { products, customers, stock }
  }, [gateway, organization.id])
  const references = useLoaded(load)
  const position = references.data?.stock.find((row) => row.id === productId)
  const reading = readExact(quantity, locale, { required: true })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (productId === '' || customerId === '' || !reading.ok) return
    const fields = { quantity: reading.value!, reference: optionalText(reference), expectedDispatchDate: optionalText(date), note: optionalText(note) }
    action.run(async () => {
      if (existing === undefined) await gateway.operations.createReservation(organization.id, { id, productId, customerId, ...fields })
      else await gateway.operations.updateReservation(organization.id, id, existing.version, fields)
      onDone()
    })
  }

  return (
    <form className="card" noValidate onSubmit={submit}>
      <KeepDraft draft={[text, customerId, quantity, reference, date, note]} />
      <div className="card__body">
        <FailureBanner failure={action.failure ?? references.failure} title={action.failure === undefined ? undefined : t('form.saveFailed')} onReload={onReload} />
        <div className="form-grid">
          <SelectField label={t('operations.reservation.customer')} required value={customerId} error={attempted && customerId === '' ? t('form.requiredField') : undefined} onChange={existing === undefined ? setCustomerId : () => {}}
            options={existing === undefined ? [{ value: '', label: t('operations.reservation.chooseCustomer') }, ...(references.data?.customers ?? []).filter((customer) => customer.active).map((customer) => ({ value: customer.id, label: customer.displayName }))]
              : [{ value: existing.customerId, label: existing.customerName }]} />
          <div className="field"><span className="field__label field__label--required">{t('operations.common.product')}</span>
            <ProductInput label={t('operations.common.product')} placeholder={t('operations.common.productPlaceholder')} text={text} products={references.data?.products ?? []} disabled={existing !== undefined}
              error={attempted && productId === '' ? t('operations.common.chooseProduct') : undefined} onChange={(next, product) => { setText(product === undefined ? next : productLabel(product)); setProductId(product?.id ?? '') }} /></div>
          <TextField label={position === undefined ? t('operations.reservation.quantity') : `${t('operations.reservation.quantity')} (${unitLabel(position.stockUnit, t)})`} required inputMode="decimal" value={quantity} onChange={setQuantity}
            error={reading.ok || (!attempted && quantity.trim() === '') ? undefined : t(reading.messageKey, { value: quantity })}
            hint={position === undefined ? undefined : t('operations.reservation.availableNow', { available: formatExact(position.available, locale), unit: unitLabel(position.stockUnit, t) })} />
          <TextField type="date" label={t('operations.reservation.expectedDispatchDate')} value={date} onChange={setDate} />
          <TextField label={t('operations.common.reference')} hint={t('operations.reservation.referenceHint')} value={reference} onChange={setReference} />
          <TextField label={t('operations.common.note')} value={note} onChange={setNote} />
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="button" disabled={action.busy} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="button button--primary" disabled={action.busy}>{action.busy ? t('common.saving') : t('common.save')}</button>
      </div>
    </form>
  )
}
