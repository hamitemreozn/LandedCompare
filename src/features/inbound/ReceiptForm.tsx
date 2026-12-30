/** Counting goods in. Saving posts to stock at once: there is no saved half-receipt. */
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppRuntime } from '../../app/runtime'
import { DISCREPANCY_REASONS, type DiscrepancyReason, type InboundLine, type InboundShipmentDocument, type ReceiptLineInput } from '../../cloud'
import { parseExactDecimal } from '../../domain/monetary/decimal'
import type { SupportedLocale } from '../../i18n'
import { Banner } from '../../ui/Feedback'
import { TextField } from '../../ui/Field'
import { KeepDraft } from '../shared/KeepDraft'
import { CellInput, CellSelect, FailureBanner } from '../shared/DocumentParts'
import { formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { optionalText } from '../shared/masterData'
import { unitLabel } from '../shared/units'
import { today, useAction } from '../shared/useDocuments'

interface Entry { readonly quantity: string; readonly inShippedUnit: boolean; readonly reason: DiscrepancyReason | ''; readonly note: string }

const remainingOf = (line: InboundLine) => {
  const left = parseExactDecimal(line.shippedStockQuantity).minus(parseExactDecimal(line.receivedStockQuantity))
  return left.isNegative() ? '0' : left.toFixed()
}

export function ReceiptForm({ shipment, locale, onPosted, onReload, onCancel }: {
  readonly shipment: InboundShipmentDocument
  readonly locale: SupportedLocale
  readonly onPosted: (shipment: InboundShipmentDocument) => void
  readonly onReload: () => void
  readonly onCancel: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [id] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({})
  const [attempted, setAttempted] = useState(false)
  const action = useAction()
  const entryOf = (line: InboundLine, from = entries): Entry => from[line.id] ?? { quantity: '', inShippedUnit: line.unitsPerShippedUnit !== undefined, reason: '', note: '' }
  const set = (line: InboundLine, patch: Partial<Entry>) => setEntries((current) => ({ ...current, [line.id]: { ...entryOf(line, current), ...patch } }))

  const errors: Record<string, string> = {}
  const lines = shipment.lines.flatMap((line): ReceiptLineInput[] => {
    const entry = entryOf(line)
    if (entry.quantity.trim() === '') return []
    // Zero is a real answer — "none of it came" — and only with its reason.
    const reading = readExact(entry.quantity, locale, { allowZero: true })
    if (!reading.ok) { errors[line.id] = t(reading.messageKey, { value: entry.quantity }); return [] }
    if (reading.value === '0' && entry.reason === '') errors[line.id] = t('operations.inbound.zeroNeedsReason')
    return [{
      id: crypto.randomUUID(), inboundShipmentLineId: line.id, receivedQuantity: reading.value!, receivedUnit: entry.inShippedUnit ? line.shippedUnit : line.stockUnit,
      ...(entry.inShippedUnit && line.unitsPerShippedUnit !== undefined ? { unitsPerReceivedUnit: line.unitsPerShippedUnit } : {}),
      ...(entry.reason === '' ? {} : { discrepancyReason: entry.reason }), ...(optionalText(entry.note) === undefined ? {} : { note: optionalText(entry.note) }),
    }]
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (lines.length === 0 || Object.keys(errors).length > 0) return
    action.run(async () => {
      onPosted(await gateway.operations.postReceipt(organization.id, { id, shipmentId: shipment.id, expectedVersion: shipment.version, receiptDate: date, note: optionalText(note), lines }))
    })
  }

  return (
    <form className="card" noValidate onSubmit={submit}>
      <KeepDraft draft={[date, note, entries]} />
      <div className="card__header"><h2 className="card__title">{t('operations.inbound.receiptTitle')}</h2></div>
      <div className="card__body">
        <FailureBanner failure={action.failure} title={t('form.saveFailed')} onReload={onReload} />
        {attempted && lines.length === 0 && Object.keys(errors).length === 0 ? <Banner tone="danger" label={t('form.saveFailed')}>{t('operations.inbound.nothingReceived')}</Banner> : null}
        <p className="text-sm text-muted">{t('operations.inbound.receiptHint')}</p>
        <div className="form-grid">
          <TextField type="date" label={t('operations.inbound.receiptDate')} required value={date} onChange={setDate} />
          <TextField label={t('operations.common.note')} value={note} onChange={setNote} />
        </div>
      </div>
      <div className="table-wrap"><table className="table table--entry">
        <caption className="visually-hidden">{t('operations.inbound.receiptTitle')}</caption>
        <thead><tr>
          <th scope="col">{t('operations.common.product')}</th><th scope="col" className="num">{t('operations.inbound.remaining')}</th><th scope="col">{t('operations.inbound.receivedNow')}</th>
          <th scope="col">{t('operations.common.unit')}</th><th scope="col">{t('operations.inbound.discrepancy')}</th><th scope="col">{t('operations.common.note')}</th>
        </tr></thead>
        <tbody>{shipment.lines.map((line) => {
          const entry = entryOf(line)
          return (
            <tr key={line.id}>
              <th scope="row"><span className="table__primary">{line.productName}</span><span className="table__secondary">{line.sku}</span></th>
              <td className="num">{formatExact(remainingOf(line), locale)} {unitLabel(line.stockUnit, t)}</td>
              <td><CellInput decimal label={`${line.productName}: ${t('operations.inbound.receivedNow')}`} value={entry.quantity} error={errors[line.id]} onChange={(quantity) => set(line, { quantity })} /></td>
              <td>{line.unitsPerShippedUnit === undefined ? unitLabel(line.shippedUnit, t) : (
                <CellSelect label={`${line.productName}: ${t('operations.common.unit')}`} value={entry.inShippedUnit ? 'SHIPPED' : 'STOCK'} onChange={(value) => set(line, { inShippedUnit: value === 'SHIPPED' })}
                  options={[{ value: 'SHIPPED', label: `${unitLabel(line.shippedUnit, t)} (${formatExact(line.unitsPerShippedUnit, locale)} ${unitLabel(line.stockUnit, t)})` }, { value: 'STOCK', label: unitLabel(line.stockUnit, t) }]} />
              )}</td>
              <td><CellSelect label={`${line.productName}: ${t('operations.inbound.discrepancy')}`} value={entry.reason} onChange={(reason) => set(line, { reason: reason as DiscrepancyReason | '' })}
                options={[{ value: '', label: t('operations.inbound.discrepancyNone') }, ...DISCREPANCY_REASONS.map((reason) => ({ value: reason, label: t(`operations.inbound.discrepancies.${reason}`) }))]} /></td>
              <td><CellInput label={`${line.productName}: ${t('operations.common.note')}`} value={entry.note} onChange={(value) => set(line, { note: value })} /></td>
            </tr>
          )
        })}</tbody>
      </table></div>
      <div className="form-actions">
        <button type="button" className="button" disabled={action.busy} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="button button--primary" disabled={action.busy}>{action.busy ? t('common.saving') : t('operations.inbound.post')}</button>
      </div>
    </form>
  )
}
