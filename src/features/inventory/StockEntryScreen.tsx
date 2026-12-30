/**
 * Goods that are already here and came with no order, one product after another.
 *
 * The ledger tells an opening balance from a later addition. Whoever is
 * writing down a shelf need not: the first entry of a product is its opening
 * balance, any other is an increase, and the page says what the total becomes.
 */
import { useCallback, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { parseExactDecimal } from '../../domain/monetary/decimal'
import type { SupportedLocale } from '../../i18n'
import { Banner } from '../../ui/Feedback'
import { TextField } from '../../ui/Field'
import { FailureBanner, LoadingCard, ProductInput } from '../shared/DocumentParts'
import { formatExact } from '../shared/exactFormat'
import { readExact } from '../shared/exactInput'
import { KeepDraft } from '../shared/KeepDraft'
import { PageHeading } from '../shared/MasterDataPage'
import { optionalText } from '../shared/masterData'
import { productLabel } from '../shared/productLabel'
import { unitLabel } from '../shared/units'
import { today, useAction, useLoaded } from '../shared/useDocuments'

export function StockEntryScreen({ locale }: { readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const load = useCallback(async () => {
    const [products, stock] = await Promise.all([gateway.catalog.listProducts(organization.id), gateway.operations.listStock(organization.id)])
    return { products: products.filter((product) => product.active), stock }
  }, [gateway, organization.id])
  const { data, failure, reload } = useLoaded(load)
  // One id per entry, so repeating a save whose answer was lost cannot post twice.
  const [id, setId] = useState(() => crypto.randomUUID())
  const [text, setText] = useState('')
  const [productId, setProductId] = useState('')
  const [quantity, setQuantity] = useState('')
  const [occurredOn, setOccurredOn] = useState(today)
  const [note, setNote] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [done, setDone] = useState<string>()
  const action = useAction()

  const position = data?.stock.find((row) => row.id === productId)
  const reading = readExact(quantity, locale, { required: true })
  const unit = position === undefined ? '' : unitLabel(position.stockUnit, t)
  // Shown to the user only. The server keeps the balance.
  const total = position === undefined || !reading.ok ? undefined : formatExact(parseExactDecimal(position.physical).plus(parseExactDecimal(reading.value!)).toFixed(), locale)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    setDone(undefined)
    if (position === undefined || !reading.ok) return
    const added = reading.value!
    action.run(async (confirmed) => {
      await gateway.operations.postMovement(organization.id, {
        id, productId: position.id, quantity: added, occurredOn, note: optionalText(note), confirmed,
        ...(position.movementCount === 0 ? { type: 'OPENING_BALANCE' as const } : { type: 'POSITIVE_ADJUSTMENT' as const, reason: 'OTHER' as const }),
      })
      setDone(t('operations.stock.entry.done', { name: position.name, quantity: formatExact(added, locale), unit, total }))
      setId(crypto.randomUUID())
      setText('')
      setProductId('')
      setQuantity('')
      setNote('')
      setAttempted(false)
      reload()
    })
  }

  return (
    <div className="page">
      <PageHeading title={t('operations.stock.entry.title')} subtitle={t('operations.stock.entry.subtitle')} back={{ href: hrefFor('inventory'), label: t('operations.common.backToList') }} />
      <FailureBanner failure={failure} onRetry={reload} />
      <div role="status">{done === undefined ? null : <Banner tone="info" label={t('operations.stock.entry.title')}>{done}</Banner>}</div>
      {data === undefined ? (failure === undefined ? <LoadingCard /> : null) : (
        <form className="card" noValidate onSubmit={submit}>
          <KeepDraft key={id} draft={[text, quantity, note]} />
          <div className="card__body">
            <FailureBanner failure={action.failure} title={t('form.saveFailed')} />
            <div className="form-grid">
              <div className="field"><span className="field__label field__label--required">{t('operations.common.product')}</span>
                <ProductInput label={t('operations.common.product')} placeholder={t('operations.common.productPlaceholder')} text={text} products={data.products}
                  error={attempted && position === undefined ? t('operations.common.chooseProduct') : undefined}
                  onChange={(next, product) => { setText(product === undefined ? next : productLabel(product)); setProductId(product?.id ?? '') }} />
                <span className="field__hint">{t('operations.stock.entry.noProduct')} <a href={hrefForNew('products')}>{t('product.newProduct')}</a></span></div>
              <TextField label={position === undefined ? t('operations.stock.entry.quantity') : `${t('operations.stock.entry.quantity')} (${unit})`} required inputMode="decimal" value={quantity} onChange={setQuantity}
                error={reading.ok || (!attempted && quantity.trim() === '') ? undefined : t(reading.messageKey, { value: quantity })}
                hint={position === undefined ? undefined : t('operations.stock.entry.now', { physical: formatExact(position.physical, locale), unit })}
                extra={total === undefined ? undefined : <span className="conversion-example" role="status">{t('operations.stock.entry.after', { total, unit })}</span>} />
              <TextField type="date" label={t('operations.common.date')} required value={occurredOn} onChange={setOccurredOn} />
              <TextField label={t('operations.common.note')} value={note} onChange={setNote} />
            </div>
            {position === undefined || position.movementCount === 0 ? null : (
              <p className="text-sm text-muted">{t('operations.stock.entry.countInstead')}: <a href={hrefFor('inventory', position.id)}>{t('operations.stock.entry.openProduct')}</a></p>
            )}
          </div>
          <div className="form-actions">
            <button type="submit" className="button button--primary" disabled={action.busy || organizationLocked}>{action.busy ? t('common.saving') : t('operations.stock.entry.save')}</button>
          </div>
        </form>
      )}
      {action.dialog}
    </div>
  )
}
