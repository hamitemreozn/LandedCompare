/** One product: its position, its movements with the documents behind them, and the manual entries. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import type { StockMovement, StockPosition } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { formatInstant } from '../../i18n/format'
import { EmptyState } from '../../ui/Feedback'
import { FailureBanner, LoadingCard } from '../shared/DocumentParts'
import { formatDate, formatExact } from '../shared/exactFormat'
import { PageHeading } from '../shared/MasterDataPage'
import { unitLabel } from '../shared/units'
import { ConfirmButton } from '../shared/ConfirmButton'
import { useAction, useLoaded } from '../shared/useDocuments'
import { MovementForm, StockCountForm } from './MovementForms'
import { Split } from './Split'
import { INCOMING_PARTS, shelfParts } from './splitParts'

const PAGE = 50

export function ProductStockScreen({ productId, locale }: { readonly productId: string; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const [form, setForm] = useState<'MOVEMENT' | 'COUNT'>()
  const [older, setOlder] = useState<readonly StockMovement[]>([])
  const [exhausted, setExhausted] = useState(false)
  const action = useAction()
  const load = useCallback(async () => {
    const [stock, movements] = await Promise.all([
      gateway.operations.readStock(organization.id, productId), gateway.operations.listProductMovements(organization.id, productId, { limit: PAGE }),
    ])
    return { stock, movements }
  }, [gateway, organization.id, productId])
  const loaded = useLoaded(load)

  if (loaded.data === undefined) {
    return (
      <div className="page">
        <PageHeading title={t('operations.stock.title')} back={{ href: hrefFor('inventory'), label: t('operations.common.backToList') }} />
        {loaded.failure === undefined ? <LoadingCard /> : <FailureBanner failure={loaded.failure} onRetry={loaded.reload} />}
      </div>
    )
  }
  const { stock } = loaded.data
  const movements = [...loaded.data.movements, ...older]
  const unit = unitLabel(stock.stockUnit, t)
  /** A posting changes every balance after it, so the history is read again from the top. */
  const refresh = () => { setForm(undefined); setOlder([]); setExhausted(false); loaded.reload() }
  const showOlder = () => action.run(async () => {
    const page = await gateway.operations.listProductMovements(organization.id, productId, { limit: PAGE, before: movements[movements.length - 1]!.sequence })
    setOlder((current) => [...current, ...page])
    setExhausted(page.length < PAGE)
  })
  const reverse = (movement: StockMovement) => action.run(async (confirmed) => {
    await gateway.operations.reverseMovement(organization.id, { id: crypto.randomUUID(), movementId: movement.id, confirmed })
    refresh()
  })

  return (
    <div className="page">
      <PageHeading title={stock.name} subtitle={`${stock.sku} · ${unit}`} back={{ href: hrefFor('inventory'), label: t('operations.common.backToList') }} action={
        <div className="row">
          <button type="button" className="button" disabled={organizationLocked} onClick={() => setForm('COUNT')}>{t('operations.stock.count')}</button>
          <button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => setForm('MOVEMENT')}>{t('operations.stock.newMovement')}</button>
        </div>
      } />
      <FailureBanner failure={loaded.failure} onRetry={loaded.reload} />
      <FailureBanner failure={action.failure} />
      <Holding stock={stock} locale={locale} />

      {form === 'MOVEMENT' ? <MovementForm stock={stock} movements={movements} locale={locale} onDone={refresh} onCancel={() => setForm(undefined)} /> : null}
      {form === 'COUNT' ? <StockCountForm key={stock.physical} stock={stock} locale={locale} onDone={refresh} onReload={loaded.reload} onCancel={() => setForm(undefined)} /> : null}

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('operations.stock.history')}</h2></div>
        {movements.length === 0 ? <EmptyState title={t('operations.stock.noMovements')} body={t('operations.stock.openingHint')} /> : (
          <>
            <div className="table-wrap"><table className="table">
              <caption className="visually-hidden">{t('operations.stock.history')}</caption>
              <thead><tr>
                <th scope="col">{t('operations.common.date')}</th><th scope="col">{t('operations.stock.kind')}</th><th scope="col">{t('operations.stock.source')}</th>
                <th scope="col" className="num">{t('operations.stock.in')}</th><th scope="col" className="num">{t('operations.stock.out')}</th><th scope="col" className="num">{t('operations.stock.balance')}</th>
                <th scope="col">{t('common.actions')}</th>
              </tr></thead>
              <tbody>{movements.map((movement) => (
                <tr key={movement.id} data-inactive={movement.reversedByMovementId !== undefined}>
                  <td>{formatDate(movement.occurredOn, locale)}<span className="table__secondary">{t('operations.stock.recordedAt', { at: formatInstant(movement.recordedAt, locale) })}</span></td>
                  <td><span className="table__primary">{t(`operations.stock.types.${movement.type}`)}</span>
                    {movement.reason === undefined ? null : <span className="table__secondary">{t(`operations.stock.reasons.${movement.reason}`)}</span>}
                    {movement.reversalOfMovementId === undefined ? null : <span className="table__secondary">{t('operations.stock.reversal')}</span>}
                    {movement.reversedByMovementId === undefined ? null : <span className="table__secondary">{t('operations.stock.reversed')}</span>}
                    {movement.negativeConfirmed ? <span className="table__secondary">{t('operations.stock.confirmedNegative')}</span> : null}
                    {movement.reservedConfirmed ? <span className="table__secondary">{t('operations.stock.confirmedReserved')}</span> : null}</td>
                  <td><MovementSource movement={movement} /></td>
                  <td className="num">{movement.direction === 'IN' ? formatExact(movement.quantity, locale) : ''}</td>
                  <td className="num">{movement.direction === 'OUT' ? formatExact(movement.quantity, locale) : ''}</td>
                  <td className="num">{formatExact(movement.balanceAfter, locale)}</td>
                  <td>{(movement.sourceKind === 'MANUAL' || movement.sourceKind === 'OPENING') && movement.reversalOfMovementId === undefined && movement.reversedByMovementId === undefined ? (
                    <ConfirmButton small label={t('operations.stock.reverse')} title={t('operations.stock.reverseTitle')} body={t('operations.stock.reverseBody')} disabled={action.busy || organizationLocked} onConfirm={() => reverse(movement)} />
                  ) : null}</td>
                </tr>
              ))}</tbody>
            </table></div>
            {movements.length >= PAGE && !exhausted ? (
              <div className="form-actions"><button type="button" className="button" disabled={action.busy} onClick={showOlder}>{t('operations.stock.more')}</button></div>
            ) : null}
          </>
        )}
      </section>
      {action.dialog}
    </div>
  )
}

/** The product's position: what is on the shelf and who it is for, and where the rest of what was ordered is. */
function Holding({ stock, locale }: { readonly stock: StockPosition; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const unit = unitLabel(stock.stockUnit, t)
  const incoming = INCOMING_PARTS.map((kind) => ({ kind, value: stock[kind] })).filter((part) => part.value !== '0')
  return (
    <section className="holding" aria-label={t('operations.stock.title')}>
      <div>
        <p className="holding__label">{t('operations.stock.available')}</p>
        <p className={stock.available.startsWith('-') ? 'holding__figure text-danger' : 'holding__figure'}>{formatExact(stock.available, locale)} <small>{unit}</small></p>
        <Split parts={shelfParts(stock)} />
        <dl className="split-key">
          <div><dt>{t('operations.stock.physical')}</dt><dd>{formatExact(stock.physical, locale)}</dd></div>
          <div data-part="held"><dt>{t('operations.stock.reserved')}</dt><dd>{formatExact(stock.reserved, locale)}</dd></div>
          <div data-part="free"><dt>{t('operations.stock.available')}</dt><dd>{formatExact(stock.available, locale)}</dd></div>
        </dl>
      </div>
      <div>
        <p className="holding__label">{t('operations.stock.incoming')}</p>
        <p className="holding__figure">{formatExact(stock.onOrder, locale)} <small>{unit}</small></p>
        <Split parts={incoming} />
        {incoming.length === 0 ? <p className="text-muted">{t('operations.stock.incomingNone')}</p> : (
          <>
            <dl className="split-key">{incoming.map(({ kind, value }) => <div key={kind} data-part={kind}><dt>{t(`operations.stock.${kind}`)}</dt><dd>{formatExact(value, locale)}</dd></div>)}</dl>
            <p className="visually-hidden">{t('operations.stock.incomingHint')}</p>
          </>
        )}
      </div>
    </section>
  )
}

/** The document a movement came from, as a link to it. */
function MovementSource({ movement }: { readonly movement: StockMovement }) {
  const route = movement.type === 'PURCHASE_RECEIPT' ? 'inbound' : 'outbound'
  return (
    <>
      {movement.documentId === undefined ? '—' : <a href={hrefFor(route, movement.documentId)}>{movement.documentCode}</a>}
      {movement.partyName === undefined ? null : <span className="table__secondary">{movement.partyName}</span>}
      {movement.note === undefined ? null : <span className="table__secondary">{movement.note}</span>}
    </>
  )
}
