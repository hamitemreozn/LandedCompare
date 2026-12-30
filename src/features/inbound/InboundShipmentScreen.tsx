/** One inbound shipment: where it is, what it carries, and what was received of it. */
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { INBOUND_STATUSES, TRANSPORT_MODES, type InboundLineInput, type InboundShipmentDocument, type InboundStatus, type InboundTracking, type TransportMode, type WarehouseReceipt } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { SelectField, TextField } from '../../ui/Field'
import { formatDecimalForInput } from '../shared/decimalInput'
import { StatusTag } from '../shared/DocumentList'
import { CellInput, FailureBanner, LoadingCard } from '../shared/DocumentParts'
import { formatDate, formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { optionalText } from '../shared/masterData'
import { Journey } from '../shared/Journey'
import { PageHeading } from '../shared/MasterDataPage'
import { SaveBar } from '../shared/SaveBar'
import { UnitCell } from '../shared/UnitCell'
import { unitLabel } from '../shared/units'
import { ConfirmButton } from '../shared/ConfirmButton'
import { today, useAction, useLoaded, type Action } from '../shared/useDocuments'
import { useUnsavedGuard } from '../shared/useUnsavedGuard'
import { ReceiptForm } from './ReceiptForm'

const DATES = ['departureDate', 'eta', 'customsClearedOn', 'actualArrivalDate'] as const
const TEXTS = ['reference', 'carrier', 'trackingRef', 'note'] as const

export function InboundShipmentScreen({ shipmentId, locale }: { readonly shipmentId: string; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const load = useCallback(() => gateway.operations.readInboundShipment(organization.id, shipmentId), [gateway, organization.id, shipmentId])
  const shipment = useLoaded(load)
  if (shipment.data === undefined) {
    return (
      <div className="page">
        <PageHeading title={t('operations.inbound.one')} back={{ href: hrefFor('inbound'), label: t('operations.common.backToList') }} />
        {shipment.failure === undefined ? <LoadingCard /> : <FailureBanner failure={shipment.failure} onRetry={shipment.reload} />}
      </div>
    )
  }
  return <LoadedShipment key={shipment.data.version} shipment={shipment.data} locale={locale} onStored={shipment.replace} onReload={shipment.reload} />
}

interface LineDraft { readonly id: string; readonly quantity: string; readonly unit: string; readonly factor: string }

function LoadedShipment({ shipment, locale, onStored, onReload }: {
  readonly shipment: InboundShipmentDocument
  readonly locale: SupportedLocale
  readonly onStored: (shipment: InboundShipmentDocument) => void
  readonly onReload: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const [tracking, setTracking] = useState(() => ({
    transportMode: shipment.transportMode ?? '', ...Object.fromEntries([...DATES, ...TEXTS].map((field) => [field, shipment[field] ?? ''])),
  }) as Record<(typeof DATES)[number] | (typeof TEXTS)[number] | 'transportMode', string>)
  const [lines, setLines] = useState<readonly LineDraft[]>(() => shipment.lines.map((line) => ({
    id: line.id, quantity: formatDecimalForInput(line.shippedQuantity, locale), unit: line.shippedUnit, factor: line.unitsPerShippedUnit === undefined ? '' : formatDecimalForInput(line.unitsPerShippedUnit, locale),
  })))
  const [baseline] = useState(() => JSON.stringify([tracking, lines]))
  const [receiving, setReceiving] = useState(false)
  const action = useAction()
  const dirty = JSON.stringify([tracking, lines]) !== baseline
  const guard = useUnsavedGuard(dirty || receiving)
  const open = shipment.status !== 'CANCELLED'
  const finished = shipment.status === 'CLOSED' || shipment.status === 'CANCELLED'
  const linesEditable = open && shipment.receipts.length === 0
  const blocked = action.busy || organizationLocked

  const errors: Record<string, string> = {}
  const content = lines.map((draft): InboundLineInput => {
    const line = shipment.lines.find((candidate) => candidate.id === draft.id)!
    const read = (field: string, text: string, required: boolean) => {
      const reading = readExact(text, locale, { required })
      if (!reading.ok) errors[`${draft.id}.${field}`] = t(reading.messageKey, { value: text })
      return reading.ok ? reading.value : undefined
    }
    const same = draft.unit.trim() === line.stockUnit
    if (draft.unit.trim() === '') errors[`${draft.id}.unit`] = t('form.requiredField')
    const factor = same ? undefined : read('factor', draft.factor, true)
    return { id: draft.id, purchaseOrderLineId: line.purchaseOrderLineId, shippedQuantity: read('quantity', draft.quantity, true) ?? '0', shippedUnit: draft.unit.trim(), ...(factor === undefined ? {} : { unitsPerShippedUnit: factor }), ...(line.note === undefined ? {} : { note: line.note }) }
  })
  const setLine = (id: string, patch: Partial<LineDraft>) => setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)))

  const save = () => action.run(async (confirmed) => {
    const cleaned: InboundTracking = {
      ...Object.fromEntries([...DATES, ...TEXTS].map((field) => [field, optionalText(tracking[field])])),
      ...(tracking.transportMode === '' ? {} : { transportMode: tracking.transportMode as TransportMode }),
    }
    onStored(await gateway.operations.updateInboundShipment(organization.id, shipment.id, shipment.version, cleaned, linesEditable ? content : undefined, confirmed))
  })
  const setStatus = (status: InboundStatus, date?: string) => action.run(async () => {
    onStored(await gateway.operations.setInboundShipmentStatus(organization.id, shipment.id, shipment.version, status, date))
  })
  const receiveButton = (className: string) => <button type="button" className={className} disabled={blocked || dirty || receiving} onClick={() => setReceiving(true)}>{t('operations.inbound.receive')}</button>
  const received = shipment.lines.some((line) => line.receivedStockQuantity !== '0')

  return (
    <div className="page">
      <PageHeading title={shipment.code} subtitle={shipment.supplierName} back={{ href: hrefFor('inbound'), label: t('operations.common.backToList') }}
        status={<StatusTag status={shipment.status} label={t(`operations.inbound.statuses.${shipment.status}`)} />}
        // Goods can be counted in before anyone marked them as arrived; then it is not the obvious next step.
        action={finished || shipment.status === 'ARRIVED' ? undefined : receiveButton('button')}
      />
      <FailureBanner failure={action.failure} title={t('form.saveFailed')} onReload={onReload} />
      {open && !receiving ? <InboundJourney shipment={shipment} locale={locale} dirty={dirty} disabled={blocked || dirty} receive={receiveButton('button button--primary')} onStatus={setStatus} /> : null}
      {receiving ? <ReceiptForm shipment={shipment} locale={locale} onPosted={onStored} onReload={onReload} onCancel={() => setReceiving(false)} /> : null}

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.common.details')}</h2>
          {shipment.purchaseOrderId === undefined ? null : <a className="button button--small" href={hrefFor('purchases', shipment.purchaseOrderId)}>{t('operations.inbound.order')}: {shipment.purchaseOrderCode}</a>}</div>
        <div className="card__body">
          <div className="form-grid">
            {DATES.map((field) => <TextField key={field} type="date" label={t(`operations.inbound.${field}`)} value={tracking[field]} onChange={(value) => setTracking((current) => ({ ...current, [field]: value }))} />)}
            <SelectField label={t('operations.inbound.transportMode')} value={tracking.transportMode} onChange={(value) => setTracking((current) => ({ ...current, transportMode: value }))}
              options={[{ value: '', label: '—' }, ...TRANSPORT_MODES.map((mode) => ({ value: mode, label: t(`operations.inbound.modes.${mode}`) }))]} />
            {TEXTS.map((field) => <TextField key={field} label={t(field === 'reference' || field === 'note' ? `operations.common.${field}` : `operations.inbound.${field}`)} value={tracking[field]} onChange={(value) => setTracking((current) => ({ ...current, [field]: value }))} />)}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.common.lines')}</h2>{open && !linesEditable ? <span className="text-sm text-muted">{t('operations.inbound.linesFrozen')}</span> : null}</div>
        <div className="table-wrap"><table className={linesEditable ? 'table table--entry' : 'table'}>
          <caption className="visually-hidden">{t('operations.common.lines')}</caption>
          <thead><tr>
            <th scope="col">{t('operations.common.product')}</th><th scope="col" className={linesEditable ? undefined : 'num'}>{t('operations.inbound.shipped')}</th>
            {linesEditable ? <><th scope="col">{t('operations.common.unit')}</th><th scope="col">{t('operations.common.unitFactorHeading')}</th></> : null}
            <th scope="col" className="num">{t('operations.inbound.received')}</th>{linesEditable && lines.length > 1 ? <th scope="col">{t('common.actions')}</th> : null}
          </tr></thead>
          <tbody>{lines.map((draft) => {
            const line = shipment.lines.find((candidate) => candidate.id === draft.id)!
            const stockUnit = unitLabel(line.stockUnit, t)
            return (
              <tr key={line.id}>
                <td><a className="table__primary" href={hrefFor('inventory', line.productId)}>{line.productName}</a><span className="table__secondary">{line.sku}</span></td>
                {linesEditable ? (
                  <>
                    <td><CellInput decimal label={`${line.productName}: ${t('operations.inbound.shipped')}`} value={draft.quantity} error={errors[`${line.id}.quantity`]} onChange={(quantity) => setLine(line.id, { quantity })} /></td>
                    <td><UnitCell label={`${line.productName}: ${t('operations.common.unit')}`} value={draft.unit} error={errors[`${line.id}.unit`]} onChange={(unit) => setLine(line.id, { unit })} /></td>
                    <td>{draft.unit.trim() === line.stockUnit ? null : <CellInput decimal label={`${line.productName}: ${t('operations.common.unitFactor', { unit: stockUnit })}`} placeholder={stockUnit} value={draft.factor} error={errors[`${line.id}.factor`]} onChange={(factor) => setLine(line.id, { factor })} />}</td>
                  </>
                ) : <td className="num">{formatExact(line.shippedQuantity, locale)} {unitLabel(line.shippedUnit, t)}</td>}
                <td className="num">{t('operations.common.of', { done: formatExact(line.receivedStockQuantity, locale), total: formatExact(line.shippedStockQuantity, locale) })} {stockUnit}</td>
                {linesEditable && lines.length > 1 ? <td><button type="button" className="button button--small button--ghost" aria-label={`${line.productName}: ${t('operations.common.removeLine')}`} onClick={() => setLines((current) => current.filter((candidate) => candidate.id !== line.id))}>{t('common.remove')}</button></td> : null}
              </tr>
            )
          })}</tbody>
        </table></div>
      </section>

      <Receipts shipment={shipment} locale={locale} action={action} disabled={blocked || dirty} onStored={onStored} />
      {shipment.status !== 'CLOSED' && open && !received ? (
        <div className="row"><ConfirmButton danger label={t('operations.inbound.cancel')} title={t('operations.inbound.cancelTitle')} body={t('operations.inbound.cancelBody')} disabled={blocked || dirty} onConfirm={() => setStatus('CANCELLED')} /></div>
      ) : null}
      {dirty ? <SaveBar text={t('operations.common.unsaved')} busy={action.busy} disabled={blocked || Object.keys(errors).length > 0} onSave={save} /> : null}
      {guard.dialog}
      {action.dialog}
    </div>
  )
}

const PLACES = ['supplier', 'way', 'customs', 'door', 'warehouse'] as const

/** The way of one shipment, with the marks that move it on. The usual next one is offered; any other is under "change status". */
function InboundJourney({ shipment, locale, dirty, disabled, receive, onStatus }: {
  readonly shipment: InboundShipmentDocument
  readonly locale: SupportedLocale
  readonly dirty: boolean
  readonly disabled: boolean
  readonly receive: ReactNode
  readonly onStatus: (status: InboundStatus, date?: string) => void
}) {
  const { t } = useTranslation()
  const [date, setDate] = useState(today)
  const { status, receiptProgress } = shipment
  const step = ({ PLANNED: 'depart', IN_TRANSIT: 'travel', IN_CUSTOMS: 'customs', CLOSED: 'done' } as Partial<Record<InboundStatus, string>>)[status]
    ?? (receiptProgress === 'FULL' ? 'finish' : receiptProgress === 'PARTIAL' ? 'receiveRest' : 'receive')
  const on = (date: string | undefined, words?: 'cleared' | 'expected') =>
    date === undefined ? undefined : words === undefined ? formatDate(date, locale) : t(`guide.journey.${words}`, { date: formatDate(date, locale) })
  const notes: Partial<Record<(typeof PLACES)[number], string>> = {
    way: on(shipment.departureDate), customs: on(shipment.customsClearedOn, 'cleared'), door: on(shipment.actualArrivalDate) ?? on(shipment.eta, 'expected'),
    warehouse: receiptProgress === 'PARTIAL' ? t('guide.journey.partly') : undefined,
  }
  const mark = (label: string, next: InboundStatus, primary: boolean) => (
    <button type="button" className={primary ? 'button button--primary' : 'button'} disabled={disabled} onClick={() => onStatus(next, next === 'IN_TRANSIT' || next === 'ARRIVED' ? date : undefined)}>{t(`guide.journey.inbound.${label}`)}</button>
  )
  return (
    <Journey
      stops={PLACES.map((place) => ({ key: place, label: t(`guide.journey.places.${place}`), note: notes[place] }))}
      current={status === 'CLOSED' || receiptProgress === 'FULL' ? PLACES.length : INBOUND_STATUSES.indexOf(status)}
      next={{ title: t(`guide.journey.inbound.${step}.title`), body: t(dirty ? 'guide.journey.saveFirst' : `guide.journey.inbound.${step}.body`) }}
      other={<StatusControl shipment={shipment} disabled={disabled} onChange={onStatus} />}
    >
      {status === 'PLANNED' || status === 'IN_TRANSIT' || status === 'IN_CUSTOMS' ? <TextField type="date" label={t('guide.journey.inbound.date')} value={date} onChange={setDate} /> : null}
      {status === 'PLANNED' ? mark('markDeparted', 'IN_TRANSIT', true) : null}
      {status === 'IN_TRANSIT' ? <>{mark('markCustoms', 'IN_CUSTOMS', false)}{mark('markArrived', 'ARRIVED', true)}</> : null}
      {status === 'IN_CUSTOMS' ? mark('markArrived', 'ARRIVED', true) : null}
      {status !== 'ARRIVED' || receiptProgress === 'NONE' ? null : receiptProgress === 'FULL' ? mark('markDone', 'CLOSED', true) : (
        <ConfirmButton label={t('guide.journey.inbound.markDone')} title={t('guide.journey.inbound.finishShort')} body={t('guide.journey.inbound.finishShortBody')} disabled={disabled} onConfirm={() => onStatus('CLOSED')} />
      )}
      {status === 'ARRIVED' && receiptProgress !== 'FULL' ? receive : null}
    </Journey>
  )
}

function StatusControl({ shipment, disabled, onChange }: { readonly shipment: InboundShipmentDocument; readonly disabled: boolean; readonly onChange: (status: InboundStatus, date?: string) => void }) {
  const { t } = useTranslation()
  const choices = INBOUND_STATUSES.filter((status) => status !== 'CANCELLED' && status !== shipment.status)
  const following = choices.find((status) => INBOUND_STATUSES.indexOf(status) > INBOUND_STATUSES.indexOf(shipment.status)) ?? 'ARRIVED'
  const [status, setStatus] = useState<InboundStatus>(following)
  const [date, setDate] = useState(today)
  const dated = status === 'IN_TRANSIT' || status === 'ARRIVED'
  return (
    <details className="disclosure journey__other">
      <summary>{t('operations.inbound.changeStatus')}</summary>
      <div className="journey__action">
        <SelectField label={t('operations.common.status')} value={status} onChange={(value) => setStatus(value as InboundStatus)} options={choices.map((value) => ({ value, label: t(`operations.inbound.statuses.${value}`) }))} />
        {dated ? <TextField type="date" label={t('operations.inbound.statusDate')} value={date} onChange={setDate} /> : null}
        <button type="button" className="button" disabled={disabled} onClick={() => onChange(status, dated ? date : undefined)}>{t('operations.inbound.apply')}</button>
      </div>
    </details>
  )
}

function Receipts({ shipment, locale, action, disabled, onStored }: {
  readonly shipment: InboundShipmentDocument
  readonly locale: SupportedLocale
  readonly action: Action
  readonly disabled: boolean
  readonly onStored: (shipment: InboundShipmentDocument) => void
}) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const reverse = (receipt: WarehouseReceipt) => action.run(async (confirmed) => {
    onStored(await gateway.operations.reverseReceipt(organization.id, { id: crypto.randomUUID(), receiptId: receipt.id, expectedVersion: shipment.version, confirmed }))
  })
  return (
    <section className="card">
      <div className="card__header"><h2 className="card__title">{t('operations.inbound.receipts')}</h2></div>
      {shipment.receipts.length === 0 ? <p className="card__body text-muted">{t('operations.inbound.noReceipts')}</p> : (
        <div className="table-wrap"><table className="table">
          <caption className="visually-hidden">{t('operations.inbound.receipts')}</caption>
          <thead><tr><th scope="col">{t('operations.common.code')}</th><th scope="col">{t('operations.inbound.receiptDate')}</th><th scope="col">{t('operations.common.lines')}</th><th scope="col">{t('common.actions')}</th></tr></thead>
          <tbody>{shipment.receipts.map((receipt) => (
            <tr key={receipt.id} data-inactive={receipt.reversedByReceiptId !== undefined || receipt.reversesReceiptId !== undefined}>
              <td><span className="table__primary">{receipt.code}</span>
                {receipt.reversesReceiptId === undefined ? null : <span className="table__secondary">{t('operations.inbound.reversal')}: {shipment.receipts.find((other) => other.id === receipt.reversesReceiptId)?.code}</span>}
                {receipt.reversedByReceiptId === undefined ? null : <span className="table__secondary">{t('operations.inbound.reversed')}</span>}
                {receipt.note === undefined ? null : <span className="table__secondary">{receipt.note}</span>}</td>
              <td>{formatDate(receipt.receiptDate, locale)}</td>
              <td>{receipt.lines.map((line) => (
                <div key={line.id}>{shipment.lines.find((candidate) => candidate.id === line.inboundShipmentLineId)?.productName}: {receipt.reversesReceiptId === undefined ? '' : '−'}{formatExact(line.receivedQuantity, locale)} {unitLabel(line.receivedUnit, t)}
                  {line.discrepancyReason === undefined ? null : ` · ${t(`operations.inbound.discrepancies.${line.discrepancyReason}`)}`}{line.note === undefined ? '' : ` (${line.note})`}</div>
              ))}</td>
              <td>{receipt.reversesReceiptId === undefined && receipt.reversedByReceiptId === undefined && shipment.status !== 'CANCELLED' ? (
                <ConfirmButton small label={t('operations.inbound.reverse')} ariaLabel={`${receipt.code}: ${t('operations.inbound.reverse')}`} title={t('operations.inbound.reverseTitle', { code: receipt.code })} body={t('operations.inbound.reverseBody')} disabled={disabled} onConfirm={() => reverse(receipt)} />
              ) : null}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  )
}
