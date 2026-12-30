import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import { INBOUND_STATUSES, type InboundShipmentSummary } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { formatInstant } from '../../i18n/format'
import { SelectField } from '../../ui/Field'
import { DocumentList, ProgressMark, StatusTag } from '../shared/DocumentList'
import { FailureBanner } from '../shared/DocumentParts'
import { formatDate } from '../shared/exactFormat'
import { PageHeading } from '../shared/MasterDataPage'
import { useAction, useLoaded } from '../shared/useDocuments'
import { linesLeftToShip } from './shipmentLines'

const OPEN = ['PLANNED', 'IN_TRANSIT', 'IN_CUSTOMS', 'ARRIVED'] as const

export function InboundScreen({ locale, creating }: { readonly locale: SupportedLocale; readonly creating: boolean }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const load = useCallback(() => gateway.operations.listInboundShipments(organization.id), [gateway, organization.id])
  const list = useLoaded(load)

  if (creating) {
    return (
      <div className="page">
        <PageHeading title={t('operations.inbound.new')} subtitle={t('operations.inbound.subtitle')} back={{ href: hrefFor('inbound'), label: t('operations.common.backToList') }} />
        <NewShipmentCard locale={locale} onCancel={() => navigateTo(hrefFor('inbound'))} />
      </div>
    )
  }
  return (
    <DocumentList<InboundShipmentSummary>
      title={t('operations.inbound.title')} subtitle={t('operations.inbound.subtitle')} emptyTitle={t('operations.inbound.empty')} emptyBody={t('operations.inbound.emptyBody')} list={list} locale={locale}
      action={<button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => navigateTo(hrefForNew('inbound'))}>{t('operations.inbound.new')}</button>}
      searchFields={(shipment) => [shipment.code, shipment.supplierName, shipment.purchaseOrderCode, shipment.reference, shipment.trackingRef, shipment.carrier]}
      statuses={INBOUND_STATUSES} openStatuses={OPEN} statusOf={(shipment) => shipment.status} statusLabel={(status) => t(`operations.inbound.statuses.${status}`)}
      columns={[
        { header: t('operations.common.code'), cell: (shipment) => <a className="table__primary" href={hrefFor('inbound', shipment.id)}>{shipment.code}</a> },
        { header: t('operations.order.supplier'), cell: (shipment) => <>{shipment.supplierName}{shipment.trackingRef === undefined ? null : <span className="table__secondary">{shipment.trackingRef}</span>}</> },
        { header: t('operations.inbound.order'), cell: (shipment) => (shipment.purchaseOrderId === undefined ? '—' : <a href={hrefFor('purchases', shipment.purchaseOrderId)}>{shipment.purchaseOrderCode}</a>) },
        { header: t('operations.inbound.eta'), cell: (shipment) => formatDate(shipment.actualArrivalDate ?? shipment.eta, locale) },
        { header: t('operations.inbound.received'), cell: (shipment) => <ProgressMark progress={shipment.receiptProgress} /> },
        { header: t('operations.common.status'), cell: (shipment) => <StatusTag status={shipment.status} label={t(`operations.inbound.statuses.${shipment.status}`)} /> },
      ]}
    />
  )
}

/** A shipment starts from a placed order and whatever of it has not been shipped. */
function NewShipmentCard({ locale, onCancel }: { readonly locale: SupportedLocale; readonly onCancel: () => void }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [orderId, setOrderId] = useState('')
  const action = useAction()
  const load = useCallback(async () => {
    const all = await gateway.operations.listPurchaseOrders(organization.id)
    return {
      shippable: all.filter((order) => order.status === 'ORDERED' && order.shipmentProgress !== 'FULL'),
      drafts: all.filter((order) => order.status === 'DRAFT'),
    }
  }, [gateway, organization.id])
  const orders = useLoaded(load)
  const create = () => action.run(async (confirmed) => {
    const order = await gateway.operations.readPurchaseOrder(organization.id, orderId)
    const shipment = await gateway.operations.createInboundShipment(organization.id, crypto.randomUUID(), order.supplierId, {}, linesLeftToShip(order), confirmed)
    navigateTo(hrefFor('inbound', shipment.id))
  })
  return (
    <section className="card">
      <div className="card__body">
        <FailureBanner failure={orders.failure ?? action.failure} onRetry={orders.failure === undefined ? undefined : orders.reload} />
        {orders.data !== undefined && orders.data.shippable.length === 0 ? (
          <>
            <p>{t('operations.inbound.noOrders')}</p>
            {orders.data.drafts.length === 0 ? <p><a href={hrefFor('purchases')}>{t('operations.inbound.toOrders')}</a></p> : (
              <>
                <p>{t('operations.inbound.draftOrders')}</p>
                <ul>
                  {orders.data.drafts.map((order) => (
                    <li key={order.id}><a href={hrefFor('purchases', order.id)}>{order.supplierName} · {formatInstant(order.createdAt, locale)}</a></li>
                  ))}
                </ul>
              </>
            )}
            <p><a href={hrefFor('outbound')}>{t('operations.inbound.toOutbound')}</a></p>
          </>
        ) : (
          <SelectField label={t('operations.inbound.order')} hint={t('operations.inbound.chooseOrderHint')} value={orderId} onChange={setOrderId}
            options={[{ value: '', label: t('operations.inbound.chooseOrder') }, ...(orders.data?.shippable ?? []).map((order) => ({ value: order.id, label: `${order.code} · ${order.supplierName}` }))]} />
        )}
      </div>
      <div className="form-actions">
        <button type="button" className="button" disabled={action.busy} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="button" className="button button--primary" disabled={action.busy || orderId === ''} onClick={create}>{t('operations.order.newShipment')}</button>
      </div>
      {action.dialog}
    </section>
  )
}
