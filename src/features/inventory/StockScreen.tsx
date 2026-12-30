/** Every product's position. The incoming breakdown sits inside "on order" and is labelled so, never as another total. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import type { StockPosition } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { downloadCsv, toCsv } from '../shared/csv'
import { DocumentList } from '../shared/DocumentList'
import { FailureBanner } from '../shared/DocumentParts'
import { formatExact } from '../shared/exactFormat'
import { compareText } from '../shared/masterData'
import { unitLabel } from '../shared/units'
import { Split } from './Split'
import { shelfParts } from './splitParts'
import { today, useLoaded } from '../shared/useDocuments'

export function StockScreen({ locale }: { readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [failure, setFailure] = useState<unknown>()
  const load = useCallback(async (): Promise<readonly StockPosition[]> => [...await gateway.operations.listStock(organization.id)].sort((left, right) => compareText(left.name, right.name, locale)), [gateway, organization.id, locale])
  const list = useLoaded(load)
  const amount = (value: string) => (value === '0' ? <span className="text-muted">0</span> : formatExact(value, locale))

  const exportStock = () => {
    const header = ['sku', 'name', 'unit'].map((key) => t({ sku: 'product.sku', name: 'product.name', unit: 'product.stockUnit' }[key]!))
    const columns = ['physical', 'reserved', 'available', 'onOrder', 'notShipped', 'inTransit', 'inCustoms', 'arrived'] as const
    downloadCsv(`stok-${today()}.csv`, toCsv(
      [...header, ...columns.map((column) => t(`operations.stock.${column}`))],
      (list.data ?? []).map((row) => [{ text: row.sku }, { text: row.name }, { text: unitLabel(row.stockUnit, t) }, ...columns.map((column) => ({ decimal: row[column] }))]), locale,
    ))
  }
  const exportMovements = async () => {
    try {
      const movements = await gateway.operations.listMovements(organization.id)
      setFailure(undefined)
      downloadCsv(`stok-hareketleri-${today()}.csv`, toCsv(
        [t('operations.common.date'), t('product.sku'), t('product.name'), t('operations.stock.kind'), t('operations.stock.in'), t('operations.stock.out'), t('product.stockUnit'),
          t('operations.stock.balance'), t('operations.stock.reason'), t('operations.common.code'), t('operations.common.note')],
        movements.map((row) => [{ text: row.occurredOn }, { text: row.sku }, { text: row.productName }, { text: t(`operations.stock.types.${row.type}`) },
          { decimal: row.direction === 'IN' ? row.quantity : undefined }, { decimal: row.direction === 'OUT' ? row.quantity : undefined }, { text: unitLabel(row.unit, t) },
          { decimal: row.balanceAfter }, { text: row.reason === undefined ? undefined : t(`operations.stock.reasons.${row.reason}`) }, { text: row.documentCode }, { text: row.note }]), locale,
      ))
    } catch (cause) {
      setFailure(cause)
    }
  }

  return (
    <DocumentList<StockPosition>
      title={t('operations.stock.title')} subtitle={t('operations.stock.subtitle')} emptyTitle={t('operations.stock.title')} emptyBody={t('operations.stock.empty')} list={list} locale={locale}
      notice={<FailureBanner failure={failure} />}
      action={list.data === undefined || list.data.length === 0 ? <a className="button button--primary" href={hrefForNew('products')}>{t('product.newProduct')}</a> : (
        <div className="row">
          <button type="button" className="button" onClick={exportStock}>{t('operations.stock.exportStock')}</button>
          <button type="button" className="button" onClick={() => void exportMovements()}>{t('operations.stock.exportMovements')}</button>
          <a className="button button--primary" href={hrefForNew('inventory')}>{t('operations.stock.entry.title')}</a>
        </div>
      )}
      searchFields={(row) => [row.sku, row.name]}
      columns={[
        { header: t('operations.common.product'), cell: (row) => <><a className="table__primary" href={hrefFor('inventory', row.id)}>{row.name}</a><span className="table__secondary">{row.sku} · {unitLabel(row.stockUnit, t)}</span></> },
        { header: t('operations.stock.physical'), numeric: true, cell: (row) => amount(row.physical) },
        { header: t('operations.stock.reserved'), numeric: true, cell: (row) => amount(row.reserved) },
        { header: t('operations.stock.available'), numeric: true, cell: (row) => <><strong className={row.available.startsWith('-') ? 'text-danger' : undefined}>{formatExact(row.available, locale)}</strong><Split thin parts={shelfParts(row)} /></> },
        { header: t('operations.stock.onOrder'), numeric: true, cell: (row) => amount(row.onOrder) },
        { header: t('operations.stock.whereIncoming'), cell: (row) => <IncomingParts row={row} locale={locale} /> },
      ]}
    />
  )
}

/** Where the ordered goods are, as words with their quantities; nothing when nothing is coming. */
export function IncomingParts({ row, locale }: { readonly row: StockPosition; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const parts = (['notShipped', 'inTransit', 'inCustoms', 'arrived'] as const).filter((part) => row[part] !== '0')
  if (parts.length === 0) return <span className="text-muted">—</span>
  return <span className="text-sm">{parts.map((part) => `${t(`operations.stock.${part}`)}: ${formatExact(row[part], locale)}`).join(' · ')}</span>
}
