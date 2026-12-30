/** Per-supplier costs, discounts and surcharges, and the manual exchange rates. */
import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COST_CATEGORIES, COST_KINDS } from '../../calculation/AdditionalCost'
import { ALLOCATION_METHODS } from '../../calculation/Allocation'
import { EmptyState } from '../../ui/Feedback'
import { SelectField, TextField } from '../../ui/Field'
import { currencyOptions } from '../shared/currencies'
import { CellInput, CellSelect } from '../shared/DocumentParts'
import { allowedBases, currenciesToConvert, emptyCost, errorPath, type CostDraft } from './projectDraft'
import type { SectionProps } from './ProjectEditor'

type Treatment = 'ADDED' | 'INCLUDED' | 'IGNORED'
/** Two stored flags, one question: does this row change the total? */
const treatmentOf = (cost: CostDraft): Treatment => (!cost.includeInComparison ? 'IGNORED' : cost.alreadyIncludedInQuote ? 'INCLUDED' : 'ADDED')
const FLAGS: Record<Treatment, Pick<CostDraft, 'includeInComparison' | 'alreadyIncludedInQuote'>> = {
  ADDED: { includeInComparison: true, alreadyIncludedInQuote: false },
  INCLUDED: { includeInComparison: true, alreadyIncludedInQuote: true },
  IGNORED: { includeInComparison: false, alreadyIncludedInQuote: false },
}

export function CostsSection({ draft, change, references, errorAt, locale }: SectionProps) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<readonly string[]>([])
  const nameOf = (id: string) => references.suppliers.find((supplier) => supplier.id === id)?.displayName ?? id
  const setCosts = (supplierId: string, update: (costs: readonly CostDraft[]) => readonly CostDraft[]) =>
    change((current) => ({ ...current, offers: current.offers.map((offer) => (offer.supplierId === supplierId ? { ...offer, costs: update(offer.costs) } : offer)) }))
  const update = (supplierId: string, id: string, patch: Partial<CostDraft>) => setCosts(supplierId, (costs) => costs.map((cost) => {
    if (cost.id !== id) return cost
    const next = { ...cost, ...patch }
    return allowedBases(next.kind, next.category).includes(next.base) ? next : { ...next, base: 'MERCHANDISE' as const }
  }))
  const choices = <T extends string>(values: readonly T[], group: string) => values.map((value) => ({ value, label: t(`analysis.cost.${group}.${value}`) }))
  const currencies = currenciesToConvert(draft)

  return (
    <>
      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('analysis.cost.title')}</h2></div>
        {draft.offers.length === 0 ? <EmptyState title={t('analysis.offer.addSupplier')} body={t('analysis.offer.noSuppliers')} /> : (
          <p className="card__body text-sm text-muted">{t('analysis.cost.hint')}</p>
        )}
        {draft.offers.map((offer) => (
          <div key={offer.supplierId} className="card__group">
            <div className="card__header">
              <h3 className="card__title">{nameOf(offer.supplierId)}</h3>
              <button type="button" className="button button--small" aria-label={`${nameOf(offer.supplierId)}: ${t('analysis.cost.add')}`}
                onClick={() => setCosts(offer.supplierId, (costs) => [...costs, emptyCost(offer.currency)])}>{t('analysis.cost.add')}</button>
            </div>
            {offer.costs.length === 0 ? <p className="card__body text-sm text-muted">{t('analysis.cost.none')}</p> : (
              <div className="table-wrap"><table className="table table--entry table--costs">
                <caption className="visually-hidden">{nameOf(offer.supplierId)}: {t('analysis.cost.title')}</caption>
                <thead><tr>
                  <th scope="col">{t('analysis.cost.kind')}</th><th scope="col">{t('analysis.cost.category')}</th><th scope="col">{t('analysis.cost.basis')}</th>
                  <th scope="col">{t('analysis.cost.amount')} / {t('analysis.cost.rate')}</th><th scope="col">{t('analysis.cost.treatment')}</th>
                  <th scope="col">{t('common.actions')}</th>
                </tr></thead>
                <tbody>{offer.costs.map((cost, index) => {
                  const row = t('analysis.cost.row', { supplier: nameOf(offer.supplierId), number: index + 1 })
                  const set = (patch: Partial<CostDraft>) => update(offer.supplierId, cost.id, patch)
                  const more = opened.includes(cost.id) || cost.label.trim() !== '' || cost.allocationMethod !== emptyCost(offer.currency).allocationMethod
                  return (
                    <Fragment key={cost.id}><tr>
                      <td><CellSelect label={`${row}: ${t('analysis.cost.kind')}`} value={cost.kind} options={choices(COST_KINDS, 'kinds')} onChange={(kind) => set({ kind: kind as CostDraft['kind'] })} /></td>
                      <td><CellSelect label={`${row}: ${t('analysis.cost.category')}`} value={cost.category} options={choices(COST_CATEGORIES, 'categories')} onChange={(category) => set({ category: category as CostDraft['category'] })} /></td>
                      <td><CellSelect label={`${row}: ${t('analysis.cost.basis')}`} value={cost.basis} options={choices(['FIXED', 'PERCENTAGE'], 'basisKinds')} onChange={(basis) => set({ basis: basis as CostDraft['basis'] })} /></td>
                      <td><div className="cell-pair">{cost.basis === 'FIXED' ? (
                        <>
                          <div><CellInput decimal label={`${row}: ${t('analysis.cost.amount')}`} value={cost.amount} error={errorAt(errorPath.cost(cost.id, 'amount'), cost.amount)} onChange={(amount) => set({ amount })} /></div>
                          <div><CellSelect label={`${row}: ${t('analysis.cost.currency')}`} value={cost.currency} options={currencyOptions(locale, cost.currency).map(({ value }) => ({ value, label: value }))} onChange={(currency) => set({ currency })} /></div>
                        </>
                      ) : (
                        <>
                          <div><CellInput decimal label={`${row}: ${t('analysis.cost.rate')}`} value={cost.rate} error={errorAt(errorPath.cost(cost.id, 'rate'), cost.rate)} onChange={(rate) => set({ rate })} /></div>
                          <div><CellSelect label={`${row}: ${t('analysis.cost.base')}`} value={cost.base} error={errorAt(errorPath.cost(cost.id, 'base'))}
                            options={choices(allowedBases(cost.kind, cost.category), 'bases')} onChange={(base) => set({ base: base as CostDraft['base'] })} /></div>
                        </>
                      )}</div></td>
                      <td><CellSelect label={`${row}: ${t('analysis.cost.treatment')}`} value={treatmentOf(cost)} options={choices(['ADDED', 'INCLUDED', 'IGNORED'], 'treatments')} onChange={(value) => set(FLAGS[value as Treatment])} /></td>
                      <td><div className="table__actions">
                        {more ? null : <button type="button" className="button button--small button--ghost" aria-label={`${row}: ${t('analysis.cost.more')}`} onClick={() => setOpened((ids) => [...ids, cost.id])}>{t('analysis.cost.more')}</button>}
                        <button type="button" className="button button--small button--ghost" aria-label={`${row}: ${t('analysis.cost.remove')}`}
                        onClick={() => setCosts(offer.supplierId, (costs) => costs.filter((candidate) => candidate.id !== cost.id))}>{t('common.remove')}</button></div></td>
                    </tr>
                    {more ? (
                      <tr className="table__detail"><td colSpan={6}><div className="form-grid" role="group" aria-label={row}>
                        <SelectField label={t('analysis.cost.allocation')} hint={t('analysis.cost.allocationHint')} value={cost.allocationMethod} options={choices(ALLOCATION_METHODS, 'allocations')} onChange={(value) => set({ allocationMethod: value as CostDraft['allocationMethod'] })} />
                        <TextField label={t('analysis.cost.label')} value={cost.label} onChange={(label) => set({ label })} />
                      </div></td></tr>
                    ) : null}</Fragment>
                  )
                })}</tbody>
              </table></div>
            )}
          </div>
        ))}
      </section>

      <section className="card">
        <div className="card__header"><h2 className="card__title">{t('analysis.rate.title')}</h2></div>
        <div className="card__body">
          {currencies.length === 0 ? <p className="text-sm text-muted">{t('analysis.rate.none', { currency: draft.baseCurrency })}</p> : (
            <>
              <p className="text-sm text-muted">{t('analysis.rate.hint')}</p>
              <div className="form-grid">{currencies.map((currency) => (
                <TextField key={currency} inputMode="decimal" label={t('analysis.rate.label', { from: currency, to: draft.baseCurrency })} value={draft.rates[currency] ?? ''}
                  hint={(draft.rates[currency] ?? '').trim() === '' ? t('analysis.rate.missing') : undefined}
                  error={errorAt(errorPath.rate(currency), draft.rates[currency])}
                  onChange={(rate) => change((current) => ({ ...current, rates: { ...current.rates, [currency]: rate } }))} />
              ))}</div>
            </>
          )}
        </div>
      </section>
    </>
  )
}
