/** The side-by-side price table, and one supplier's packs, minimums and terms beneath it. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { EmptyState } from '../../ui/Feedback'
import { TextAreaField, TextField } from '../../ui/Field'
import { currencyOptions } from '../shared/currencies'
import { CellInput, CellSelect } from '../shared/DocumentParts'
import { compareText } from '../shared/masterData'
import { UnitCell } from '../shared/UnitCell'
import { unitLabel } from '../shared/units'
import { emptyOffer, emptyPrice, errorPath, type OfferDraft, type PriceDraft, type RequirementDraft } from './projectDraft'
import type { SectionProps } from './ProjectEditor'
import { NewSupplier } from './NewSupplier'

export function QuotesSection({ draft, change, references, onSupplierAdded, errorAt, locale }: SectionProps) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<string>()
  const cancelRemoving = useCallback(() => setRemoving(undefined), [])
  const nameOf = (id: string) => references.suppliers.find((supplier) => supplier.id === id)?.displayName ?? id

  const updateOffer = (supplierId: string, patch: (offer: OfferDraft) => Partial<OfferDraft>) =>
    change((current) => ({ ...current, offers: current.offers.map((offer) => (offer.supplierId === supplierId ? { ...offer, ...patch(offer) } : offer)) }))
  const updatePrice = (supplierId: string, line: RequirementDraft, patch: Partial<PriceDraft>) =>
    updateOffer(supplierId, (offer) => ({ prices: { ...offer.prices, [line.id]: { ...(offer.prices[line.id] ?? emptyPrice(line.unit)), ...patch } } }))

  const available = references.suppliers
    .filter((supplier) => supplier.active && !draft.offers.some((offer) => offer.supplierId === supplier.id))
    .sort((left, right) => compareText(left.displayName, right.displayName, locale))
  const addOffer = (id: string) => { change((current) => ({ ...current, offers: [...current.offers, emptyOffer(id, current.baseCurrency)] })); setSelected(id) }
  // An empty list to choose from would look like a broken one.
  const addSupplier = available.length === 0 ? null : (
    <CellSelect
      label={t('analysis.offer.addSupplier')} value=""
      options={[{ value: '', label: t('analysis.offer.chooseSupplier') }, ...available.map((supplier) => ({ value: supplier.id, label: supplier.displayName }))]}
      onChange={(id) => { if (id !== '') addOffer(id) }}
    />
  )
  const current = draft.offers.find((offer) => offer.supplierId === selected) ?? draft.offers[0]

  return (
    <>
      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('analysis.offer.title')}</h2><div className="row row--end">{addSupplier}
          <button type="button" className="button button--small" aria-expanded={adding} onClick={() => setAdding(true)}>{t('analysis.offer.newSupplier')}</button></div></div>
        {available.length === 0 && !adding ? <p className="card__body text-sm">{t('analysis.offer.allUsed')}</p> : null}
        {adding ? (
          <NewSupplier suppliers={references.suppliers} used={draft.offers.map((offer) => offer.supplierId)} locale={locale} onCancel={() => setAdding(false)}
            onChosen={(supplier, created) => { if (created) onSupplierAdded(supplier); addOffer(supplier.id); setAdding(false) }} />
        ) : null}
        {draft.offers.length === 0 ? <EmptyState title={t('analysis.offer.addSupplier')} body={t('analysis.offer.noSuppliers')} />
          : draft.requirements.length === 0 ? <EmptyState title={t('analysis.requirement.title')} body={t('analysis.offer.noRequirements')} /> : (
            <>
              <p className="card__body text-sm text-muted">{t('analysis.offer.hint')}</p>
              <div className="table-wrap"><table className="table table--entry table--matrix">
                <caption className="visually-hidden">{t('analysis.offer.title')}</caption>
                <thead><tr>
                  <th scope="col">{t('analysis.requirement.product')}</th>
                  {draft.offers.map((offer) => (
                    <th scope="col" key={offer.supplierId}>
                      <span className="table__primary">{nameOf(offer.supplierId)}</span>
                      <CellSelect label={`${nameOf(offer.supplierId)}: ${t('analysis.offer.currency')}`} value={offer.currency}
                        options={currencyOptions(locale, offer.currency).map(({ value }) => ({ value, label: value }))}
                        onChange={(currency) => updateOffer(offer.supplierId, () => ({ currency }))} />
                    </th>
                  ))}
                </tr></thead>
                <tbody>{draft.requirements.map((line) => (
                  <tr key={line.id}>
                    <th scope="row"><span className="table__primary">{line.productName || '—'}</span>
                      <span className="table__secondary">{t('analysis.offer.needed')}: {line.quantity || '—'} {unitLabel(line.unit, t)}</span></th>
                    {draft.offers.map((offer) => {
                      const price = offer.prices[line.id]
                      return (
                        <td key={offer.supplierId}>
                          <CellInput decimal label={t('analysis.offer.priceFor', { supplier: nameOf(offer.supplierId), product: line.productName })}
                            value={price?.unitPrice ?? ''} error={errorAt(errorPath.price(offer.supplierId, line.id, 'unitPrice'), price?.unitPrice)}
                            onChange={(unitPrice) => updatePrice(offer.supplierId, line, { unitPrice })} />
                          {price === undefined || price.unitPrice.trim() === '' ? null : (
                            <span className="table__secondary">/ {unitLabel(price.quotedUnit || line.unit, t)}{price.unitsPerQuotedUnit === '' ? '' : ` (${price.unitsPerQuotedUnit} ${unitLabel(line.unit, t)})`}</span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}</tbody>
              </table></div>
            </>
          )}
      </section>

      {current === undefined || draft.requirements.length === 0 ? null : (
        <section className="card">
          <div className="card__header">
            <h2 className="card__title">{t('analysis.offer.details')}</h2>
            <div className="row row--end">
              <CellSelect label={t('analysis.offer.detailsFor')} value={current.supplierId} onChange={setSelected}
                options={draft.offers.map((offer) => ({ value: offer.supplierId, label: nameOf(offer.supplierId) }))} />
              <button type="button" className="button button--small button--ghost" onClick={() => setRemoving(current.supplierId)}>{t('analysis.offer.removeSupplier')}</button>
            </div>
          </div>
          <div className="table-wrap"><table className="table table--entry">
            <caption>{t('analysis.offer.packHint')} {t('analysis.offer.moq')}: {t('analysis.offer.moqHint')}</caption>
            <thead><tr>
              <th scope="col">{t('analysis.requirement.product')}</th><th scope="col">{t('analysis.offer.quotedUnit')}</th>
              <th scope="col">{t('analysis.offer.pack')}</th><th scope="col">{t('analysis.offer.moq')}</th>
            </tr></thead>
            <tbody>{draft.requirements.map((line) => {
              const price = current.prices[line.id]
              const quoted = price !== undefined && price.unitPrice.trim() !== ''
              const at = (field: 'quotedUnit' | 'unitsPerQuotedUnit' | 'moq', typed?: string) => errorAt(errorPath.price(current.supplierId, line.id, field), typed)
              return (
                <tr key={line.id}>
                  <th scope="row"><span className="table__primary">{line.productName || '—'}</span>
                    {quoted ? null : <span className="table__secondary">{t('analysis.offer.notPriced')}</span>}</th>
                  <td><UnitCell label={`${line.productName}: ${t('analysis.offer.quotedUnit')}`} value={price?.quotedUnit ?? line.unit} disabled={!quoted} error={at('quotedUnit')}
                    onChange={(quotedUnit) => updatePrice(current.supplierId, line, { quotedUnit })} /></td>
                  <td><CellInput decimal label={`${line.productName}: ${t('analysis.offer.pack')}`} value={price?.unitsPerQuotedUnit ?? ''} disabled={!quoted}
                    error={at('unitsPerQuotedUnit', price?.unitsPerQuotedUnit)} onChange={(unitsPerQuotedUnit) => updatePrice(current.supplierId, line, { unitsPerQuotedUnit })} /></td>
                  <td><CellInput decimal label={`${line.productName}: ${t('analysis.offer.moq')}`} value={price?.moq ?? ''} disabled={!quoted}
                    error={at('moq', price?.moq)} onChange={(moq) => updatePrice(current.supplierId, line, { moq })} /></td>
                </tr>
              )
            })}</tbody>
          </table></div>
          <div className="card__body"><fieldset className="form-section">
            <legend className="form-section__title">{t('analysis.offer.terms')}</legend>
            <div className="form-grid">
              <div className="field"><span className="field__label">{t('analysis.offer.quoteDate')}</span>
                <CellInput type="date" label={t('analysis.offer.quoteDate')} value={current.quoteDate} onChange={(quoteDate) => updateOffer(current.supplierId, () => ({ quoteDate }))} /></div>
              {(['incoterm', 'paymentTerms', 'leadTime', 'warranty'] as const).map((field) => (
                <TextField key={field} label={t(`analysis.offer.${field}`)} value={current[field]} onChange={(value) => updateOffer(current.supplierId, () => ({ [field]: value }))} />
              ))}
              <TextAreaField label={t('analysis.offer.notes')} wide rows={2} value={current.notes} onChange={(notes) => updateOffer(current.supplierId, () => ({ notes }))} />
            </div>
          </fieldset></div>
        </section>
      )}

      {removing === undefined ? null : (
        <ConfirmDialog
          title={t('analysis.offer.removeSupplierTitle', { name: nameOf(removing) })} body={t('analysis.offer.removeSupplierBody')}
          confirmLabel={t('analysis.offer.removeSupplier')} cancelLabel={t('common.cancel')} onCancel={cancelRemoving}
          onConfirm={() => { change((value) => ({ ...value, offers: value.offers.filter((offer) => offer.supplierId !== removing) })); setRemoving(undefined) }}
        />
      )}
    </>
  )
}
