import { useCallback, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppRuntime } from '../../app/runtime'
import { ADJUSTMENT_REASONS, MANUAL_MOVEMENT_TYPES, type AdjustmentReason, type ManualMovementType, type StockMovement, type StockPosition } from '../../cloud'
import { parseExactDecimal } from '../../domain/monetary/decimal'
import type { SupportedLocale } from '../../i18n'
import { SelectField, TextField } from '../../ui/Field'
import { KeepDraft } from '../shared/KeepDraft'
import { FailureBanner } from '../shared/DocumentParts'
import { formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { optionalText } from '../shared/masterData'
import { unitLabel } from '../shared/units'
import { today, useAction, useLoaded } from '../shared/useDocuments'

export function MovementForm({ stock, movements, locale, onDone, onCancel }: {
  readonly stock: StockPosition
  readonly movements: readonly StockMovement[]
  readonly locale: SupportedLocale
  readonly onDone: () => void
  readonly onCancel: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  // One id per form, so repeating a save whose answer was lost cannot post twice.
  const [id] = useState(() => crypto.randomUUID())
  const hasOpening = movements.some((movement) => movement.type === 'OPENING_BALANCE' && movement.reversalOfMovementId === undefined && movement.reversedByMovementId === undefined)
  const types = MANUAL_MOVEMENT_TYPES.filter((type) => type !== 'OPENING_BALANCE' || !hasOpening)
  const [type, setType] = useState<ManualMovementType>(stock.movementCount === 0 ? 'OPENING_BALANCE' : types[0]!)
  const [quantity, setQuantity] = useState('')
  const [occurredOn, setOccurredOn] = useState(today)
  const [reason, setReason] = useState<AdjustmentReason>('CORRECTION')
  const [note, setNote] = useState('')
  const [line, setLine] = useState('')
  const [error, setError] = useState<string>()
  const action = useAction()
  const adjustment = type === 'POSITIVE_ADJUSTMENT' || type === 'NEGATIVE_ADJUSTMENT'

  const loadDispatches = useCallback(async () => {
    const shipments = await gateway.operations.listOutboundShipments(organization.id)
    const sent = shipments.filter((shipment) => (shipment.status === 'DISPATCHED' || shipment.status === 'DELIVERED') && shipment.dispatchReversedAt === undefined)
      .sort((left, right) => (right.dispatchedOn ?? '').localeCompare(left.dispatchedOn ?? ''))
    const relevant = new Set(movements.filter((movement) => movement.type === 'CUSTOMER_DISPATCH').map((movement) => movement.documentId))
    const documents = await Promise.all(sent.filter((shipment) => relevant.has(shipment.id)).slice(0, 20).map((shipment) => gateway.operations.readOutboundShipment(organization.id, shipment.id)))
    return documents.flatMap((shipment) => shipment.lines.filter((candidate) => candidate.productId === stock.id)
      .map((candidate) => ({ value: candidate.id, label: `${shipment.code} · ${shipment.customerName ?? shipment.recipientNote ?? ''} · ${formatExact(candidate.quantity, locale)}` })))
  }, [gateway, organization.id, movements, stock.id, locale])
  const dispatches = useLoaded(loadDispatches)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const reading = readExact(quantity, locale, { required: true })
    if (!reading.ok) return setError(t(reading.messageKey, { value: quantity }))
    action.run(async (confirmed) => {
      await gateway.operations.postMovement(organization.id, {
        id, productId: stock.id, type, quantity: reading.value!, occurredOn, note: optionalText(note), confirmed,
        ...(adjustment ? { reason } : {}), ...(type === 'CUSTOMER_RETURN' && line !== '' ? { outboundShipmentLineId: line } : {}),
      })
      onDone()
    })
  }

  return (
    <form className="card" noValidate onSubmit={submit}>
      <KeepDraft draft={[type, quantity, occurredOn, reason, note, line]} />
      <div className="card__header"><h2 className="card__title">{t('operations.stock.newMovement')}</h2></div>
      <div className="card__body">
        <FailureBanner failure={action.failure} title={t('form.saveFailed')} />
        <div className="form-grid">
          <SelectField label={t('operations.stock.kind')} value={type} onChange={(value) => setType(value as ManualMovementType)} options={types.map((value) => ({ value, label: t(`operations.stock.types.${value}`) }))} />
          <TextField label={`${t('operations.common.quantity')} (${unitLabel(stock.stockUnit, t)})`} inputMode="decimal" required autoFocus value={quantity} error={error} onChange={(value) => { setQuantity(value); setError(undefined) }} />
          <TextField type="date" label={t('operations.common.date')} required value={occurredOn} onChange={setOccurredOn} />
          {adjustment ? <SelectField label={t('operations.stock.reason')} value={reason} onChange={(value) => setReason(value as AdjustmentReason)} options={ADJUSTMENT_REASONS.map((value) => ({ value, label: t(`operations.stock.reasons.${value}`) }))} /> : null}
          {type === 'CUSTOMER_RETURN' ? <SelectField label={t('operations.stock.outboundLine')} value={line} onChange={setLine} options={[{ value: '', label: t('operations.stock.outboundLineNone') }, ...(dispatches.data ?? [])]} /> : null}
          <TextField label={t('operations.common.note')} value={note} onChange={setNote} />
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="button" disabled={action.busy} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="button button--primary" disabled={action.busy}>{action.busy ? t('common.saving') : t('common.save')}</button>
      </div>
      {action.dialog}
    </form>
  )
}

export function StockCountForm({ stock, locale, onDone, onReload, onCancel }: {
  readonly stock: StockPosition
  readonly locale: SupportedLocale
  readonly onDone: () => void
  readonly onReload: () => void
  readonly onCancel: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [id] = useState(() => crypto.randomUUID())
  const [counted, setCounted] = useState('')
  const [occurredOn, setOccurredOn] = useState(today)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string>()
  const action = useAction()
  const unit = unitLabel(stock.stockUnit, t)
  const reading = readExact(counted, locale, { required: true, allowZero: true })
  // Shown to the user only. The server computes the difference it posts.
  const difference = reading.ok ? parseExactDecimal(reading.value!).minus(parseExactDecimal(stock.physical)).toFixed() : undefined

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!reading.ok) return setError(t(reading.messageKey, { value: counted }))
    action.run(async () => {
      await gateway.operations.recordStockCount(organization.id, { id, productId: stock.id, counted: reading.value!, expectedPhysical: stock.physical, occurredOn, note: optionalText(note) })
      onDone()
    })
  }

  return (
    <form className="card" noValidate onSubmit={submit}>
      <KeepDraft draft={[counted, occurredOn, note]} />
      <div className="card__header"><h2 className="card__title">{t('operations.stock.count')}</h2></div>
      <div className="card__body">
        <FailureBanner failure={action.failure} title={t('form.saveFailed')} onReload={onReload} />
        <p className="text-sm text-muted">{t('operations.stock.countHint', { physical: formatExact(stock.physical, locale), unit })}</p>
        <div className="form-grid">
          <TextField label={`${t('operations.stock.counted')} (${unit})`} inputMode="decimal" required autoFocus value={counted} error={error} onChange={(value) => { setCounted(value); setError(undefined) }}
            extra={difference === undefined ? undefined : (
              <span className="conversion-example" role="status">{difference === '0' ? t('operations.stock.countAgrees')
                : t('operations.stock.countDifference', { difference: `${difference.startsWith('-') ? '' : '+'}${formatExact(difference, locale)}`, unit })}</span>
            )} />
          <TextField type="date" label={t('operations.common.date')} required value={occurredOn} onChange={setOccurredOn} />
          <TextField label={t('operations.common.note')} value={note} onChange={setNote} />
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="button" disabled={action.busy} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="button button--primary" disabled={action.busy}>{action.busy ? t('common.saving') : t('operations.stock.saveCount')}</button>
      </div>
    </form>
  )
}
