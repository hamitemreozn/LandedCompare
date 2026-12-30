/** One customer shipment, new or stored. Stock leaves on "dispatch" and at no other moment. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { OutboundFields, OutboundLineInput, OutboundShipmentDocument, OutboundStatus } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { Banner, EmptyState } from '../../ui/Feedback'
import { SelectField, TextField } from '../../ui/Field'
import { formatDecimalForInput } from '../shared/decimalInput'
import { StatusTag } from '../shared/DocumentList'
import { CellInput, CellSelect, FailureBanner, LoadingCard, ProductInput } from '../shared/DocumentParts'
import { formatDate, formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { optionalText } from '../shared/masterData'
import { Journey } from '../shared/Journey'
import { PageHeading } from '../shared/MasterDataPage'
import { SaveBar } from '../shared/SaveBar'
import { productLabel } from '../shared/productLabel'
import { unitLabel } from '../shared/units'
import { ConfirmButton } from '../shared/ConfirmButton'
import { today, useAction, useLoaded } from '../shared/useDocuments'
import { useUnsavedGuard } from '../shared/useUnsavedGuard'

interface LineDraft { readonly id: string; readonly productId: string; readonly text: string; readonly quantity: string; readonly reservationId: string }

export function OutboundShipmentScreen({ shipmentId, locale }: { readonly shipmentId: string; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const load = useCallback(() => gateway.operations.readOutboundShipment(organization.id, shipmentId), [gateway, organization.id, shipmentId])
  const shipment = useLoaded(load)
  if (shipment.data === undefined) {
    return (
      <div className="page">
        <PageHeading title={t('operations.outbound.one')} back={{ href: hrefFor('outbound'), label: t('operations.common.backToList') }} />
        {shipment.failure === undefined ? <LoadingCard /> : <FailureBanner failure={shipment.failure} onRetry={shipment.reload} />}
      </div>
    )
  }
  return <OutboundShipmentForm key={shipment.data.version} shipment={shipment.data} locale={locale} onStored={shipment.replace} onReload={shipment.reload} />
}

export function OutboundShipmentForm({ shipment, locale, onStored, onReload, onCancel }: {
  readonly shipment?: OutboundShipmentDocument
  readonly locale: SupportedLocale
  readonly onStored?: (shipment: OutboundShipmentDocument) => void
  readonly onReload?: () => void
  readonly onCancel?: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const [id] = useState(() => shipment?.id ?? crypto.randomUUID())
  const [fields, setFields] = useState(() => ({
    customerId: shipment?.customerId ?? '', recipientNote: shipment?.recipientNote ?? '', plannedDispatchDate: shipment?.plannedDispatchDate ?? '',
    reference: shipment?.reference ?? '', carrier: shipment?.carrier ?? '', note: shipment?.note ?? '',
  }))
  const [lines, setLines] = useState<readonly LineDraft[]>(() => (shipment?.lines ?? []).map((line) => ({
    id: line.id, productId: line.productId, text: `${line.sku} — ${line.productName}`, quantity: formatDecimalForInput(line.quantity, locale), reservationId: line.reservationId ?? '',
  })))
  const [baseline] = useState(() => JSON.stringify([fields, lines]))
  const [date, setDate] = useState(today)
  const [attempted, setAttempted] = useState(false)
  const action = useAction()
  const dirty = JSON.stringify([fields, lines]) !== baseline
  const guard = useUnsavedGuard(dirty && !action.busy)
  const status: OutboundStatus = shipment?.status ?? 'DRAFT'
  const editable = status === 'DRAFT'
  const reversed = shipment?.dispatchReversedAt !== undefined
  const blocked = action.busy || organizationLocked

  const load = useCallback(async () => {
    const [products, customers, stock, reservations] = await Promise.all([
      gateway.catalog.listProducts(organization.id), gateway.catalog.listCustomers(organization.id), gateway.operations.listStock(organization.id), gateway.operations.listReservations(organization.id),
    ])
    return { products, customers, stock, reservations: reservations.filter((row) => row.status === 'ACTIVE') }
  }, [gateway, organization.id])
  const references = useLoaded(load)
  const set = (patch: Partial<typeof fields>) => setFields((current) => ({ ...current, ...patch }))
  const setLine = (lineId: string, patch: Partial<LineDraft>) => setLines((current) => current.map((line) => (line.id === lineId ? { ...line, ...patch } : line)))

  const errors: Record<string, string> = {}
  if (fields.customerId === '' && fields.recipientNote.trim() === '') errors.recipient = t('operations.outbound.recipientRequired')
  const content = lines.map((line): OutboundLineInput => {
    const reading = readExact(line.quantity, locale, { required: true })
    if (line.productId === '') errors[`${line.id}.product`] = t('operations.common.chooseProduct')
    if (!reading.ok) errors[`${line.id}.quantity`] = t(reading.messageKey, { value: line.quantity })
    return { id: line.id, productId: line.productId, quantity: reading.ok ? reading.value! : '0', ...(line.reservationId === '' ? {} : { reservationId: line.reservationId }) }
  })
  const errorAt = (path: string, typed: string) => (attempted || typed.trim() !== '' ? errors[path] : undefined)

  const save = () => {
    setAttempted(true)
    if (editable && Object.keys(errors).length > 0) return
    const cleaned: OutboundFields = {
      ...(fields.customerId === '' ? {} : { customerId: fields.customerId }), recipientNote: optionalText(fields.recipientNote), plannedDispatchDate: optionalText(fields.plannedDispatchDate),
      reference: optionalText(fields.reference), carrier: optionalText(fields.carrier), note: optionalText(fields.note),
    }
    action.run(async () => {
      if (shipment === undefined) {
        await gateway.operations.createOutboundShipment(organization.id, id, cleaned, content)
        navigateTo(hrefFor('outbound', id))
      } else {
        onStored!(await gateway.operations.updateOutboundShipment(organization.id, id, shipment.version, cleaned, editable ? content : undefined))
      }
    })
  }
  const setStatus = (next: OutboundStatus) => action.run(async () => {
    onStored!(await gateway.operations.setOutboundShipmentStatus(organization.id, id, shipment!.version, next, next === 'DELIVERED' ? date : undefined))
  })
  const dispatch = () => action.run(async (confirmed) => {
    onStored!(await gateway.operations.dispatchOutboundShipment(organization.id, id, shipment!.version, date, confirmed))
  })
  const step = status === 'DELIVERED' ? 'done' : status === 'DISPATCHED' ? 'deliver' : lines.length === 0 ? 'empty' : 'dispatch'
  const reverse = () => action.run(async () => { onStored!(await gateway.operations.reverseDispatch(organization.id, id, shipment!.version)) })

  const addLine = <button type="button" className="button button--small" onClick={() => setLines((current) => [...current, { id: crypto.randomUUID(), productId: '', text: '', quantity: '', reservationId: '' }])}>{t('operations.common.addLine')}</button>

  return (
    <div className="page">
      <PageHeading title={shipment?.code ?? t('operations.outbound.new')} subtitle={shipment === undefined ? t('operations.outbound.subtitle') : shipment.customerName ?? shipment.recipientNote}
        back={{ href: hrefFor('outbound'), label: t('operations.common.backToList') }}
        status={shipment === undefined ? undefined : <StatusTag status={status} label={t(`operations.outbound.statuses.${status}`)} />}
      />
      <FailureBanner failure={action.failure} title={t('form.saveFailed')} onReload={onReload} />
      <FailureBanner failure={references.failure} onRetry={references.reload} />
      {reversed ? <Banner tone="info" label={t('operations.common.status')}>{t('operations.outbound.reversed')}</Banner> : null}
      {attempted && editable && Object.keys(errors).length > 0 ? <Banner tone="danger" label={t('form.saveFailed')}>{t('operations.common.fixErrors', { count: Object.keys(errors).length })}</Banner> : null}
      {shipment === undefined || status === 'CANCELLED' || reversed ? null : (
        <Journey
          stops={[{ key: 'warehouse' }, { key: 'way', note: shipment.dispatchedOn }, { key: 'customer', note: shipment.deliveredDate }]
            .map(({ key, note }) => ({ key, label: t(`guide.journey.places.${key}`), note: note === undefined ? undefined : formatDate(note, locale) }))}
          current={status === 'DRAFT' ? 0 : status === 'DISPATCHED' ? 1 : 3}
          next={{ title: t(`guide.journey.outbound.${step}.title`), body: t(dirty ? 'guide.journey.saveFirst' : `guide.journey.outbound.${step}.body`) }}
        >
          {status === 'DELIVERED' ? null : (
            <>
              <TextField type="date" label={t(status === 'DRAFT' ? 'operations.outbound.dispatchedOn' : 'operations.outbound.deliveredDate')} value={date} onChange={setDate} />
              {status === 'DRAFT' ? (
                <ConfirmButton primary label={t('operations.outbound.dispatch')} title={t('operations.outbound.dispatchTitle')} body={t('operations.outbound.dispatchBody')} disabled={blocked || dirty || lines.length === 0} onConfirm={dispatch} />
              ) : <button type="button" className="button button--primary" disabled={blocked || dirty} onClick={() => setStatus('DELIVERED')}>{t('operations.outbound.deliver')}</button>}
            </>
          )}
        </Journey>
      )}

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.common.details')}</h2></div>
        <div className="card__body"><div className="form-grid">
          {editable ? (
            <>
              <SelectField label={t('operations.outbound.customer')} value={fields.customerId} error={errorAt('recipient', '')}
                // A reservation belongs to one customer; another one cannot use it.
                onChange={(customerId) => { set({ customerId }); setLines((current) => current.map((line) => ({ ...line, reservationId: '' }))) }}
                options={[{ value: '', label: t('operations.outbound.noCustomer') }, ...(references.data?.customers ?? []).filter((customer) => customer.active || customer.id === fields.customerId).map((customer) => ({ value: customer.id, label: customer.displayName }))]} />
              <TextField label={t('operations.outbound.recipientNote')} hint={t('operations.outbound.recipientHint')} value={fields.recipientNote} onChange={(recipientNote) => set({ recipientNote })} />
              <TextField type="date" label={t('operations.outbound.plannedDispatchDate')} value={fields.plannedDispatchDate} onChange={(plannedDispatchDate) => set({ plannedDispatchDate })} />
            </>
          ) : (
            <dl className="facts form-grid__wide">
              <div><dt>{t('operations.outbound.customer')}</dt><dd>{shipment!.customerName ?? shipment!.recipientNote}</dd></div>
              {shipment!.dispatchedOn === undefined ? null : <div><dt>{t('operations.outbound.dispatchedOn')}</dt><dd>{formatDate(shipment!.dispatchedOn, locale)}</dd></div>}
              {shipment!.deliveredDate === undefined ? null : <div><dt>{t('operations.outbound.deliveredDate')}</dt><dd>{formatDate(shipment!.deliveredDate, locale)}</dd></div>}
            </dl>
          )}
          {status === 'CANCELLED' ? null : (
            <>
              <TextField label={t('operations.common.reference')} hint={t('operations.outbound.referenceHint')} value={fields.reference} onChange={(reference) => set({ reference })} />
              <TextField label={t('operations.outbound.carrier')} value={fields.carrier} onChange={(carrier) => set({ carrier })} />
              <TextField label={t('operations.common.note')} value={fields.note} onChange={(note) => set({ note })} />
            </>
          )}
        </div></div>
      </section>

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.common.lines')}</h2>
          {editable && lines.length > 0 ? addLine : null}</div>
        {lines.length === 0 ? <EmptyState title={t('operations.common.noLines')} body={editable ? t('operations.common.noLinesHint') : ''} action={editable ? addLine : undefined} /> : (
          <div className="table-wrap"><table className={editable ? 'table table--entry' : 'table'}>
            <caption className="visually-hidden">{t('operations.common.lines')}</caption>
            <thead><tr>
              <th scope="col">{t('operations.common.product')}</th>{editable ? <th scope="col">{t('operations.outbound.reservation')}</th> : null}
              <th scope="col" className={editable ? undefined : 'num'}>{t('operations.common.quantity')}</th>{editable ? <><th scope="col" className="num">{t('operations.outbound.available')}</th><th scope="col">{t('common.actions')}</th></> : null}
            </tr></thead>
            <tbody>{lines.map((line, index) => {
              const row = t('operations.common.line', { number: index + 1 })
              const stored = shipment?.lines.find((candidate) => candidate.id === line.id)
              if (!editable) {
                return (
                  <tr key={line.id}>
                    <td><a className="table__primary" href={hrefFor('inventory', line.productId)}>{stored!.productName}</a><span className="table__secondary">{stored!.sku}</span></td>
                    <td className="num">{formatExact(stored!.quantity, locale)} {unitLabel(stored!.stockUnit, t)}
                      {stored!.returnedQuantity === '0' ? null : <span className="table__secondary">{t('operations.outbound.returned', { quantity: formatExact(stored!.returnedQuantity, locale), unit: unitLabel(stored!.stockUnit, t) })}</span>}</td>
                  </tr>
                )
              }
              const position = references.data?.stock.find((candidate) => candidate.id === line.productId)
              const unit = position === undefined ? '' : unitLabel(position.stockUnit, t)
              const reservations = (references.data?.reservations ?? []).filter((candidate) => candidate.productId === line.productId && candidate.customerId === fields.customerId)
              return (
                <tr key={line.id}>
                  <td className="table__wide"><ProductInput label={`${row}: ${t('operations.common.product')}`} placeholder={t('operations.common.productPlaceholder')} text={line.text} products={references.data?.products ?? []}
                    error={errorAt(`${line.id}.product`, '')} onChange={(text, product) => setLine(line.id, { text: product === undefined ? text : productLabel(product), productId: product?.id ?? '', reservationId: '' })} /></td>
                  <td>{reservations.length === 0 && line.reservationId === '' ? <span className="text-muted">{t('operations.outbound.noReservation')}</span> : (
                    <CellSelect label={`${row}: ${t('operations.outbound.reservation')}`} value={line.reservationId}
                      onChange={(reservationId) => setLine(line.id, { reservationId, ...(line.quantity === '' && reservationId !== '' ? { quantity: formatDecimalForInput(reservations.find((candidate) => candidate.id === reservationId)!.remainingQuantity, locale) } : {}) })}
                      options={[{ value: '', label: t('operations.outbound.noReservation') }, ...reservations.map((candidate) => ({ value: candidate.id, label: t('operations.outbound.reservationOption', { remaining: formatExact(candidate.remainingQuantity, locale), unit, reference: candidate.reference === undefined ? '' : ` · ${candidate.reference}` }) }))]} />
                  )}</td>
                  <td><CellInput decimal label={`${row}: ${t('operations.common.quantity')}`} placeholder={unit} value={line.quantity} error={errorAt(`${line.id}.quantity`, line.quantity)} onChange={(quantity) => setLine(line.id, { quantity })} /></td>
                  <td className="num">{position === undefined ? '—' : `${formatExact(position.available, locale)} ${unit}`}</td>
                  <td><button type="button" className="button button--small button--ghost" aria-label={`${row}: ${t('operations.common.removeLine')}`} onClick={() => setLines((current) => current.filter((candidate) => candidate.id !== line.id))}>{t('common.remove')}</button></td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </section>

      {shipment === undefined ? null : (
        <div className="row">
          {status === 'DRAFT' ? <ConfirmButton danger label={t('operations.outbound.cancel')} title={t('operations.outbound.cancelTitle')} body={t('operations.outbound.cancelBody')} disabled={blocked || dirty} onConfirm={() => setStatus('CANCELLED')} /> : null}
          {status === 'DISPATCHED' && !reversed ? <ConfirmButton danger label={t('operations.outbound.reverse')} title={t('operations.outbound.reverseTitle')} body={t('operations.outbound.reverseBody')} disabled={blocked || dirty} onConfirm={reverse} /> : null}
          {status === 'DELIVERED' ? <button type="button" className="button" disabled={blocked || dirty} onClick={() => setStatus('DISPATCHED')}>{t('operations.outbound.undeliver')}</button> : null}
        </div>
      )}
      {shipment === undefined ? <SaveBar text={t('guide.journey.notSaved')} busy={action.busy} disabled={blocked || !dirty} onSave={save} onCancel={onCancel} />
        : dirty ? <SaveBar text={t('operations.common.unsaved')} busy={action.busy} disabled={blocked} onSave={save} /> : null}
      {guard.dialog}
      {action.dialog}
    </div>
  )
}
