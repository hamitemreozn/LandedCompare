import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { PurchaseOrderSummary } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { DocumentList, ProgressMark, StatusTag } from '../shared/DocumentList'
import { formatAmount, formatDate } from '../shared/exactFormat'
import { useLoaded } from '../shared/useDocuments'
import { PurchaseOrderForm } from './PurchaseOrderForm'

const STATUSES = ['DRAFT', 'ORDERED', 'CLOSED', 'CANCELLED'] as const
const OPEN = ['DRAFT', 'ORDERED'] as const

export function PurchaseOrdersScreen({ locale, creating }: { readonly locale: SupportedLocale; readonly creating: boolean }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const load = useCallback(() => gateway.operations.listPurchaseOrders(organization.id), [gateway, organization.id])
  const list = useLoaded(load)
  if (creating) return <PurchaseOrderForm locale={locale} onCancel={() => navigateTo(hrefFor('purchases'))} />

  return (
    <DocumentList<PurchaseOrderSummary>
      title={t('operations.order.title')} subtitle={t('operations.order.subtitle')} emptyTitle={t('operations.order.empty')} emptyBody={t('operations.order.emptyBody')} list={list} locale={locale}
      action={<button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => navigateTo(hrefForNew('purchases'))}>{t('operations.order.new')}</button>}
      searchFields={(order) => [order.code, order.supplierName, order.reference, order.note]}
      statuses={STATUSES} openStatuses={OPEN} statusOf={(order) => order.status} statusLabel={(status) => t(`operations.order.statuses.${status}`)}
      columns={[
        { header: t('operations.common.code'), cell: (order) => <a className="table__primary" href={hrefFor('purchases', order.id)}>{order.code ?? t('operations.common.draftNumber')}</a> },
        { header: t('operations.order.supplier'), cell: (order) => <>{order.supplierName}{order.reference === undefined ? null : <span className="table__secondary">{order.reference}</span>}</> },
        { header: t('operations.order.orderDate'), cell: (order) => formatDate(order.orderDate, locale) },
        { header: t('operations.order.expectedDate'), cell: (order) => formatDate(order.expectedDate, locale) },
        { header: t('operations.order.total'), numeric: true, cell: (order) => formatAmount(order.total, order.currency, locale) },
        { header: t('operations.order.received'), cell: (order) => (order.status === 'DRAFT' || order.status === 'CANCELLED' ? '—' : <ProgressMark progress={order.receiptProgress} />) },
        { header: t('operations.common.status'), cell: (order) => <StatusTag status={order.status} label={t(`operations.order.statuses.${order.status}`)} /> },
      ]}
    />
  )
}
