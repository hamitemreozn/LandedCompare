/** One product: its position, its movements with the documents behind them, and the manual entries. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import type { StockMovement } from '../../cloud'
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
        <PageHeading title={t('operations.stock.title')} subtitle={t('operations.stock.subtitle')} action={<a className="button" href={hrefFor('inventory')}>{t('operations.common.backToList')}</a>} />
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
      <PageHeading title={stock.name} subtitle={`${stock.sku} · ${unit}`} action={
        <div className="row">
          <a className="button" href={hrefFor('inventory')}>{t('operations.common.backToList')}</a>
          <button type="button" className="button" disabled={organizationLocked} onClick={() => setForm('COUNT')}>{t('operations.stock.count')}</button>
          <button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => setForm('MOVEMENT')}>{t('operations.stock.newMovement')}</button>
        </div>
      } />
      <FailureBanner failure={loaded.failure} onRetry={loaded.reload} />
      <FailureBanner failure={action.failure} />
      <div className="stat-grid">
        {(['physical', 'reserved', 'available', 'onOrder'] as const).map((figure) => (
          <div className="stat" key={figure}>
            <span className="stat__label">{t(`operations.stock.${figure}`)}</span>
            <span className={figure === 'available' && stock.available.startsWith('-') ? 'stat__value text-danger' : 'stat__value'}>{formatExact(stock[figure], locale)}</span>
            <span className="stat__meta">{figure !== 'onOrder' || stock.onOrder === '0' ? unit
              : (['notShipped', 'inTransit', 'inCustoms', 'arrived'] as const).filter((part) => stock[part] !== '0').map((part) => `${t(`operations.stock.${part}`)}: ${formatExact(stock[part], locale)}`).join(' · ')}</span>
          </div>
        ))}
      </div>
      <p className="text-sm text-muted">{t('operations.stock.explain')}</p>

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
