/**
 * One purchase order, new or stored.
 *
 * A draft is edited freely. Once placed, its lines and prices are shown, not
 * edited; only the expected date, the supplier's reference and the note stay
 * open — the server refuses anything else.
 */
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { ProductRecord, PurchaseOrderDocument, PurchaseOrderFields, PurchaseOrderLineInput, PurchaseOrderStatus } from '../../cloud'
import { parseExactDecimal } from '../../domain/monetary/decimal'
import type { SupportedLocale } from '../../i18n'
import { formatInstant } from '../../i18n/format'
import { Banner, EmptyState } from '../../ui/Feedback'
import { SelectField, TextField } from '../../ui/Field'
import { currencyOptions } from '../shared/currencies'
import { formatDecimalForInput } from '../shared/decimalInput'
import { StatusTag } from '../shared/DocumentList'
import { CellInput, FailureBanner, LoadingCard, ProductInput } from '../shared/DocumentParts'
import { formatAmount, formatDate, formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { optionalText } from '../shared/masterData'
import { Journey } from '../shared/Journey'
import { PageHeading } from '../shared/MasterDataPage'
import { SaveBar } from '../shared/SaveBar'
import { productLabel } from '../shared/productLabel'
import { UnitCell } from '../shared/UnitCell'
import { unitLabel } from '../shared/units'
import { ConfirmButton } from '../shared/ConfirmButton'
import { today, useAction, useLoaded } from '../shared/useDocuments'
import { useUnsavedGuard } from '../shared/useUnsavedGuard'
import { linesLeftToShip } from '../inbound/shipmentLines'

const NO_PRODUCTS: readonly ProductRecord[] = []

interface LineDraft {
  readonly id: string
  readonly productId: string
  readonly text: string
  readonly quantity: string
  readonly unit: string
  readonly factor: string
  readonly price: string
  readonly note?: string
}

export function PurchaseOrderScreen({ orderId, locale }: { readonly orderId: string; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const load = useCallback(() => gateway.operations.readPurchaseOrder(organization.id, orderId), [gateway, organization.id, orderId])
  const order = useLoaded(load)
  if (order.data === undefined) {
    return (
      <div className="page">
        <PageHeading title={t('operations.order.one')} back={{ href: hrefFor('purchases'), label: t('operations.common.backToList') }} />
        {order.failure === undefined ? <LoadingCard /> : <FailureBanner failure={order.failure} onRetry={order.reload} />}
      </div>
    )
  }
  return <PurchaseOrderForm key={order.data.version} order={order.data} locale={locale} onStored={order.replace} onReload={order.reload} />
}

export function PurchaseOrderForm({ order, locale, onStored, onReload, onCancel }: {
  readonly order?: PurchaseOrderDocument
  readonly locale: SupportedLocale
  readonly onStored?: (order: PurchaseOrderDocument) => void
  readonly onReload?: () => void
  readonly onCancel?: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const load = useCallback(async () => {
    const [products, suppliers] = await Promise.all([gateway.catalog.listProducts(organization.id), gateway.catalog.listSuppliers(organization.id)])
    return { products, suppliers }
  }, [gateway, organization.id])
  const references = useLoaded(load)
  const [id] = useState(() => order?.id ?? crypto.randomUUID())
  const shown = (value: string | undefined) => (value === undefined ? '' : formatDecimalForInput(value, locale))
  const [fields, setFields] = useState<PurchaseOrderFields>(() => ({
    supplierId: order?.supplierId ?? '', currency: order?.currency ?? 'USD', expectedDate: order?.expectedDate ?? '', incoterm: order?.incoterm ?? '',
    paymentTerms: order?.paymentTerms ?? '', reference: order?.reference ?? '', note: order?.note ?? '',
  }))
  const [lines, setLines] = useState<readonly LineDraft[]>(() => (order?.lines ?? []).map((line) => ({
    id: line.id, productId: line.productId, text: `${line.sku} — ${line.description}`, quantity: shown(line.orderedQuantity), unit: line.orderedUnit,
    factor: shown(line.unitsPerOrderedUnit), price: shown(line.unitPrice), note: line.note,
  })))
  const [baseline] = useState(() => JSON.stringify([fields, lines]))
  const [attempted, setAttempted] = useState(false)
  const action = useAction()
  const dirty = JSON.stringify([fields, lines]) !== baseline
  const guard = useUnsavedGuard(dirty && !action.busy)
  const status: PurchaseOrderStatus = order?.status ?? 'DRAFT'
  const editable = status === 'DRAFT'
  const open = status !== 'CANCELLED'

  const products = references.data?.products ?? NO_PRODUCTS
  const { errors, content, total } = useMemo(() => readLines(lines, order, products, locale), [lines, order, products, locale])
  const problems = { ...errors, ...(fields.supplierId === '' ? { supplier: 'form.requiredField' } : {}) }
  const errorAt = (path: string, typed?: string) => {
    const key = (problems as Record<string, string>)[path]
    return key === undefined || (!attempted && (key === 'form.requiredField' || key === 'operations.common.chooseProduct')) ? undefined : t(key, { value: typed })
  }
  const setLine = (lineId: string, patch: Partial<LineDraft>) => setLines((current) => current.map((line) => (line.id === lineId ? { ...line, ...patch } : line)))
  const set = (patch: Partial<PurchaseOrderFields>) => setFields((current) => ({ ...current, ...patch }))

  const save = () => {
    setAttempted(true)
    if (editable && Object.keys(problems).length > 0) return
    const cleaned: PurchaseOrderFields = {
      supplierId: fields.supplierId, currency: fields.currency, expectedDate: optionalText(fields.expectedDate ?? ''), incoterm: optionalText(fields.incoterm ?? ''),
      paymentTerms: optionalText(fields.paymentTerms ?? ''), reference: optionalText(fields.reference ?? ''), note: optionalText(fields.note ?? ''),
    }
    action.run(async () => {
      if (order === undefined) {
        await gateway.operations.createPurchaseOrder(organization.id, id, cleaned, content)
        navigateTo(hrefFor('purchases', id))
      } else {
        onStored!(await gateway.operations.updatePurchaseOrder(organization.id, id, order.version, cleaned, editable ? content : undefined))
      }
    })
  }
  const setStatus = (next: PurchaseOrderStatus) => action.run(async () => {
    onStored!(await gateway.operations.setPurchaseOrderStatus(organization.id, id, order!.version, next, next === 'ORDERED' ? today() : undefined))
  })
  const toShip = order === undefined || status !== 'ORDERED' ? [] : linesLeftToShip(order)
  const createShipment = () => action.run(async (confirmed) => {
    const shipment = await gateway.operations.createInboundShipment(organization.id, crypto.randomUUID(), order!.supplierId, {}, toShip, confirmed)
    navigateTo(hrefFor('inbound', shipment.id))
  })

  const blocked = action.busy || organizationLocked
  const closeButton = <ConfirmButton label={t('operations.order.close')} title={t('operations.order.closeTitle')} body={t('operations.order.closeBody')} disabled={blocked || dirty} onConfirm={() => setStatus('CLOSED')} />
  const addLine = <button type="button" className="button button--small" onClick={() => setLines((current) => [...current, { id: crypto.randomUUID(), productId: '', text: '', quantity: '', unit: '', factor: '', price: '' }])}>{t('operations.common.addLine')}</button>

  return (
    <div className="page">
      <PageHeading
        title={order?.code ?? (order === undefined ? t('operations.order.new') : t('guide.finder.kinds.orderDraft'))}
        subtitle={order === undefined ? t('operations.order.subtitle') : order.supplierName}
        status={order === undefined ? undefined : <StatusTag status={status} label={t(`operations.order.statuses.${status}`)} />}
        back={{ href: hrefFor('purchases'), label: t('operations.common.backToList') }}
      />
      <FailureBanner failure={action.failure} title={t('form.saveFailed')} onReload={onReload} />
      <FailureBanner failure={references.failure} onRetry={references.reload} />
      {attempted && editable && Object.keys(problems).length > 0 ? <Banner tone="danger" label={t('form.saveFailed')}>{t('operations.common.fixErrors', { count: Object.keys(problems).length })}</Banner> : null}
      {order === undefined || !open ? null : (
        <Journey {...orderJourney(order, toShip.length > 0, dirty, locale, t)}>
          {status === 'DRAFT' ? <ConfirmButton primary label={t('operations.order.place')} title={t('operations.order.placeTitle')} body={t('operations.order.placeBody')} disabled={blocked || dirty || lines.length === 0} onConfirm={() => setStatus('ORDERED')} />
            : status !== 'ORDERED' ? null
              : toShip.length > 0 ? <button type="button" className="button button--primary" disabled={blocked || dirty} onClick={createShipment}>{t('operations.order.newShipment')}</button>
                : order.receiptProgress === 'FULL' ? closeButton : <a className="button" href={hrefFor('inbound')}>{t('guide.journey.order.toShipments')}</a>}
        </Journey>
      )}

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.common.details')}</h2></div>
        <div className="card__body"><div className="form-grid">
          {editable ? (
            <>
              <SelectField label={t('operations.order.supplier')} required value={fields.supplierId} error={errorAt('supplier')} onChange={(supplierId) => set({ supplierId })}
                options={[{ value: '', label: t('operations.order.chooseSupplier') }, ...(references.data?.suppliers ?? []).filter((supplier) => supplier.active || supplier.id === fields.supplierId).map((supplier) => ({ value: supplier.id, label: supplier.displayName }))]} />
              <SelectField label={t('operations.order.currency')} value={fields.currency} options={currencyOptions(locale, fields.currency)} onChange={(currency) => set({ currency })} />
              <TextField label={t('operations.order.incoterm')} value={fields.incoterm ?? ''} onChange={(incoterm) => set({ incoterm })} />
              <TextField label={t('operations.order.paymentTerms')} value={fields.paymentTerms ?? ''} onChange={(paymentTerms) => set({ paymentTerms })} />
            </>
          ) : (
            <dl className="facts form-grid__wide">
              <div><dt>{t('operations.order.supplier')}</dt><dd>{order!.supplierName}</dd></div>
              <div><dt>{t('operations.order.orderDate')}</dt><dd>{formatDate(order!.orderDate, locale)}</dd></div>
              {order!.incoterm === undefined ? null : <div><dt>{t('operations.order.incoterm')}</dt><dd>{order!.incoterm}</dd></div>}
              {order!.paymentTerms === undefined ? null : <div><dt>{t('operations.order.paymentTerms')}</dt><dd>{order!.paymentTerms}</dd></div>}
            </dl>
          )}
          {open ? (
            <>
              <TextField type="date" label={t('operations.order.expectedDate')} value={fields.expectedDate ?? ''} onChange={(expectedDate) => set({ expectedDate })} />
              <TextField label={t('operations.common.reference')} hint={t('operations.order.referenceHint')} value={fields.reference ?? ''} onChange={(reference) => set({ reference })} />
              <TextField label={t('operations.common.note')} value={fields.note ?? ''} onChange={(note) => set({ note })} />
            </>
          ) : null}
        </div></div>
      </section>

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.common.lines')}</h2>
          {editable && lines.length > 0 ? addLine : editable ? null
            : open ? <span className="text-sm text-muted">{t('operations.order.frozen')}</span> : null}</div>
        {lines.length === 0 ? <EmptyState title={t('operations.common.noLines')} body={editable ? t('operations.common.noLinesHint') : ''} action={editable ? addLine : undefined} /> : editable ? (
          <div className="table-wrap"><table className="table table--entry">
            <caption className="visually-hidden">{t('operations.common.lines')}</caption>
            <thead><tr>
              <th scope="col">{t('operations.common.product')}</th><th scope="col">{t('operations.common.quantity')}</th><th scope="col">{t('operations.common.unit')}</th>
              <th scope="col">{t('operations.common.unitFactorHeading')}</th><th scope="col">{t('operations.order.unitPrice')}</th><th scope="col">{t('common.actions')}</th>
            </tr></thead>
            <tbody>{lines.map((line, index) => {
              const row = t('operations.common.line', { number: index + 1 })
              const product = products.find((candidate) => candidate.id === line.productId)
              const stockUnit = product === undefined ? '' : unitLabel(product.stockUnit, t)
              return (
                <tr key={line.id}>
                  <td className="table__wide"><ProductInput label={`${row}: ${t('operations.common.product')}`} placeholder={t('operations.common.productPlaceholder')} text={line.text} products={products} error={errorAt(`${line.id}.product`)}
                    onChange={(text, match) => setLine(line.id, match === undefined ? { text, productId: '' } : {
                      text: productLabel(match), productId: match.id, unit: match.defaultPurchaseUnit ?? match.stockUnit,
                      factor: match.defaultPurchaseUnit === undefined || match.defaultPurchaseUnit === match.stockUnit ? '' : shown(match.unitsPerPurchaseUnit?.value),
                    })} /></td>
                  <td><CellInput decimal label={`${row}: ${t('operations.common.quantity')}`} value={line.quantity} error={errorAt(`${line.id}.quantity`, line.quantity)} onChange={(quantity) => setLine(line.id, { quantity })} /></td>
                  <td><UnitCell label={`${row}: ${t('operations.common.unit')}`} value={line.unit} error={errorAt(`${line.id}.unit`)} onChange={(unit) => setLine(line.id, { unit })} /></td>
                  <td>{product === undefined || line.unit === product.stockUnit ? null : <CellInput decimal label={`${row}: ${t('operations.common.unitFactor', { unit: stockUnit })}`} placeholder={stockUnit} value={line.factor} error={errorAt(`${line.id}.factor`, line.factor)} onChange={(factor) => setLine(line.id, { factor })} />}</td>
                  <td><CellInput decimal label={`${row}: ${t('operations.order.unitPrice')}`} value={line.price} error={errorAt(`${line.id}.price`, line.price)} onChange={(price) => setLine(line.id, { price })} /></td>
                  <td><button type="button" className="button button--small button--ghost" aria-label={`${row}: ${t('operations.common.removeLine')}`} onClick={() => setLines((current) => current.filter((candidate) => candidate.id !== line.id))}>{t('common.remove')}</button></td>
                </tr>
              )
            })}</tbody>
          </table></div>
        ) : (
          <div className="table-wrap"><table className="table">
            <caption className="visually-hidden">{t('operations.common.lines')}</caption>
            <thead><tr>
              <th scope="col">{t('operations.common.product')}</th><th scope="col" className="num">{t('operations.order.ordered')}</th><th scope="col" className="num">{t('operations.order.unitPrice')}</th>
              <th scope="col" className="num">{t('operations.order.lineTotal')}</th><th scope="col" className="num">{t('operations.order.shipped')}</th><th scope="col" className="num">{t('operations.order.received')}</th>
            </tr></thead>
            <tbody>{order!.lines.map((line) => {
              const stockUnit = unitLabel(line.stockUnit, t)
              const progress = (done: string) => `${t('operations.common.of', { done: formatExact(done, locale), total: formatExact(line.orderedStockQuantity, locale) })} ${stockUnit}`
              return (
                <tr key={line.id}>
                  <td><a className="table__primary" href={hrefFor('inventory', line.productId)}>{line.description}</a><span className="table__secondary">{line.sku}</span></td>
                  <td className="num">{formatExact(line.orderedQuantity, locale)} {unitLabel(line.orderedUnit, t)}</td>
                  <td className="num">{formatAmount(line.unitPrice, order!.currency, locale)}</td>
                  <td className="num">{formatAmount(parseExactDecimal(line.orderedQuantity).times(parseExactDecimal(line.unitPrice)).toFixed(), order!.currency, locale)}</td>
                  <td className="num">{progress(line.shippedStockQuantity)}</td>
                  <td className="num">{progress(line.receivedStockQuantity)}</td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
        {lines.length === 0 ? null : <p className="card__body card__total"><strong>{t('operations.order.total')}: {total === undefined ? '—' : formatAmount(total, fields.currency, locale)}</strong></p>}
      </section>

      {order?.analysisRef === undefined ? null : (
        <section className="card">
          <div className="card__header"><h2 className="card__title">{t('operations.order.analysis')}</h2><a className="button button--small" href={hrefFor('analysis', order.analysisRef.projectId)}>{t('operations.order.analysisOpen')}</a></div>
          <p className="card__body">{t('operations.order.analysisText', {
            date: order.analysisRef.decidedAt === undefined ? '—' : formatInstant(order.analysisRef.decidedAt, locale), project: order.analysisRef.projectName,
            total: formatAmount(order.analysisRef.settledLandedTotal, order.analysisRef.baseCurrency, locale), count: order.analysisRef.comparedSupplierCount ?? 1,
          })}</p>
        </section>
      )}

      {order === undefined ? null : (
        <div className="row">
          {status === 'ORDERED' && (toShip.length > 0 || order.receiptProgress !== 'FULL') ? closeButton : null}
          {status === 'CLOSED' ? <button type="button" className="button" disabled={blocked || dirty} onClick={() => setStatus('ORDERED')}>{t('operations.order.reopen')}</button> : null}
          {status === 'DRAFT' || (status === 'ORDERED' && order.shipmentProgress === 'NONE') ? <ConfirmButton danger label={t('operations.order.cancel')} title={t('operations.order.cancelTitle')} body={t('operations.order.cancelBody')} disabled={blocked || dirty} onConfirm={() => setStatus('CANCELLED')} /> : null}
        </div>
      )}
      {order === undefined ? <SaveBar text={t('guide.journey.notSaved')} busy={action.busy} disabled={blocked || !dirty} onSave={save} onCancel={onCancel} />
        : dirty ? <SaveBar text={t('operations.common.unsaved')} busy={action.busy} disabled={blocked} onSave={save} /> : null}
      {guard.dialog}
      {action.dialog}
    </div>
  )
}

/** Which stop the goods of an order are at, and the sentence that goes with it. */
function orderJourney(order: PurchaseOrderDocument, leftToShip: boolean, dirty: boolean, locale: SupportedLocale, t: (key: string) => string): Pick<Parameters<typeof Journey>[0], 'stops' | 'current' | 'next'> {
  const arrived = order.receiptProgress === 'FULL'
  const step = order.status === 'DRAFT' ? 'place' : order.status === 'CLOSED' ? 'done' : arrived && !leftToShip ? 'finish' : !leftToShip ? 'wait' : order.shipmentProgress === 'NONE' ? 'ship' : 'shipRest'
  const current = order.status === 'DRAFT' ? 0 : order.status === 'CLOSED' ? 4 : arrived ? 3 : order.shipmentProgress === 'NONE' ? 1 : 2
  const place = (key: string, note?: string) => ({ key, label: t(`guide.journey.places.${key}`), note })
  return {
    current,
    stops: [
      place('draft'), place('supplier', order.orderDate === undefined ? undefined : formatDate(order.orderDate, locale)), place('way'),
      place('warehouse', order.receiptProgress === 'PARTIAL' ? t('guide.journey.partly') : undefined),
    ],
    next: { title: t(`guide.journey.order.${step}.title`), body: t(step === 'place' && dirty ? 'guide.journey.saveFirst' : `guide.journey.order.${step}.body`) },
  }
}

function readLines(lines: readonly LineDraft[], order: PurchaseOrderDocument | undefined, products: readonly ProductRecord[], locale: SupportedLocale): {
  readonly errors: Record<string, string>
  readonly content: readonly PurchaseOrderLineInput[]
  readonly total: string | undefined
} {
  const errors: Record<string, string> = {}
  let total: ReturnType<typeof parseExactDecimal> | undefined = parseExactDecimal('0')
  const content = lines.map((line): PurchaseOrderLineInput => {
    const read = (field: string, text: string, rules: { required?: boolean; allowZero?: boolean }) => {
      const reading = readExact(text, locale, rules)
      if (!reading.ok) errors[`${line.id}.${field}`] = reading.messageKey
      return reading.ok ? reading.value : undefined
    }
    if (line.productId === '') errors[`${line.id}.product`] = 'operations.common.chooseProduct'
    if (line.unit.trim() === '') errors[`${line.id}.unit`] = 'form.requiredField'
    const quantity = read('quantity', line.quantity, { required: true })
    const price = read('price', line.price, { required: true, allowZero: true })
    const product = products.find((candidate) => candidate.id === line.productId)
    // A box whose contents nobody stated would count as one piece.
    const factor = read('factor', product?.stockUnit === line.unit.trim() ? '' : line.factor, { required: product !== undefined && product.stockUnit !== line.unit.trim() })
    total = total === undefined || quantity === undefined || price === undefined ? undefined : total.plus(parseExactDecimal(quantity).times(parseExactDecimal(price)))
    const stored = order?.lines.find((candidate) => candidate.id === line.id && candidate.productId === line.productId)
    return {
      id: line.id, productId: line.productId, description: stored?.description ?? line.text.split(' — ').slice(1).join(' — '), orderedQuantity: quantity ?? '0', orderedUnit: line.unit.trim(),
      unitPrice: price ?? '0', ...(factor === undefined ? {} : { unitsPerOrderedUnit: factor }), ...(line.note === undefined ? {} : { note: line.note }),
      ...(stored?.sourceQuoteItemId === undefined ? {} : { sourceQuoteItemId: stored.sourceQuoteItemId }), ...(stored?.sourceRequirementId === undefined ? {} : { sourceRequirementId: stored.sourceRequirementId }),
    }
  })
  return { errors, content, total: total?.toFixed() }
}
