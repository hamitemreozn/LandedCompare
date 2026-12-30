import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { OutboundShipmentSummary } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { DocumentList, StatusTag } from '../shared/DocumentList'
import { formatDate } from '../shared/exactFormat'
import { useLoaded } from '../shared/useDocuments'
import { OutboundShipmentForm } from './OutboundShipmentForm'

const STATUSES = ['DRAFT', 'DISPATCHED', 'DELIVERED', 'CANCELLED'] as const
const OPEN = ['DRAFT', 'DISPATCHED'] as const

export function OutboundScreen({ locale, creating }: { readonly locale: SupportedLocale; readonly creating: boolean }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const load = useCallback(() => gateway.operations.listOutboundShipments(organization.id), [gateway, organization.id])
  const list = useLoaded(load)
  if (creating) return <OutboundShipmentForm locale={locale} onCancel={() => navigateTo(hrefFor('outbound'))} />

  return (
    <DocumentList<OutboundShipmentSummary>
      title={t('operations.outbound.title')} subtitle={t('operations.outbound.subtitle')} emptyTitle={t('operations.outbound.empty')} emptyBody={t('operations.outbound.emptyBody')} list={list} locale={locale}
      action={<button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => navigateTo(hrefForNew('outbound'))}>{t('operations.outbound.new')}</button>}
      searchFields={(shipment) => [shipment.code, shipment.customerName, shipment.recipientNote, shipment.reference, shipment.carrier]}
      statuses={STATUSES} openStatuses={OPEN} statusOf={(shipment) => shipment.status} statusLabel={(status) => t(`operations.outbound.statuses.${status}`)}
      columns={[
        { header: t('operations.common.code'), cell: (shipment) => <a className="table__primary" href={hrefFor('outbound', shipment.id)}>{shipment.code}</a> },
        { header: t('operations.outbound.customer'), cell: (shipment) => shipment.customerName ?? shipment.recipientNote },
        { header: t('operations.outbound.dispatchedOn'), cell: (shipment) => formatDate(shipment.dispatchedOn ?? shipment.plannedDispatchDate, locale) },
        { header: t('operations.common.reference'), cell: (shipment) => shipment.reference ?? '—' },
        { header: t('operations.common.status'), cell: (shipment) => <><StatusTag status={shipment.status} label={t(`operations.outbound.statuses.${shipment.status}`)} />{shipment.dispatchReversedAt === undefined ? null : <span className="table__secondary">{t('operations.outbound.reversed')}</span>}</> },
      ]}
    />
  )
}
