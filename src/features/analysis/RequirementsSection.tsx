import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../ui/Feedback'
import { CellInput, ProductInput } from '../shared/DocumentParts'
import { UnitCell } from '../shared/UnitCell'
import { emptyRequirement, errorPath, type RequirementDraft } from './projectDraft'
import type { SectionProps } from './ProjectEditor'

export function RequirementsSection({ draft, change, references, errorAt }: SectionProps) {
  const { t } = useTranslation()
  const update = (id: string, patch: Partial<RequirementDraft>) =>
    change((current) => ({ ...current, requirements: current.requirements.map((line) => (line.id === id ? { ...line, ...patch } : line)) }))
  const add = () => change((current) => ({ ...current, requirements: [...current.requirements, emptyRequirement()] }))
  const remove = (id: string) => change((current) => ({
    ...current,
    requirements: current.requirements.filter((line) => line.id !== id),
    offers: current.offers.map((offer) => ({ ...offer, prices: Object.fromEntries(Object.entries(offer.prices).filter(([key]) => key !== id)) })),
  }))
  const addButton = <button type="button" className="button" onClick={add}>{t('analysis.requirement.add')}</button>

  return (
    <section className="card">
      <div className="card__header"><h2 className="card__title">{t('analysis.requirement.title')}</h2></div>
      {draft.requirements.length === 0 ? (
        <EmptyState title={t('analysis.requirement.title')} body={t('analysis.requirement.empty')} action={addButton} />
      ) : (
        <>
          <p className="card__body text-sm text-muted">{t('analysis.requirement.hint')}</p>
          <div className="table-wrap"><table className="table table--entry">
            <caption className="visually-hidden">{t('analysis.requirement.title')}</caption>
            <thead><tr>
              <th scope="col">{t('analysis.requirement.product')}</th><th scope="col">{t('analysis.requirement.quantity')}</th>
              <th scope="col">{t('analysis.requirement.unit')}</th><th scope="col">{t('common.actions')}</th>
            </tr></thead>
            <tbody>{draft.requirements.map((line, index) => {
              const row = t('analysis.requirement.line', { number: index + 1 })
              return (
                <tr key={line.id}>
                  <td className="table__wide">
                    <ProductInput
                      label={`${row}: ${t('analysis.requirement.product')}`} placeholder={t('analysis.requirement.productPlaceholder')}
                      text={line.productName} products={references.products} error={errorAt(errorPath.requirement(line.id, 'productName'))}
                      onChange={(text, product) => update(line.id, product === undefined
                        ? { productName: text, productId: '', sku: '' }
                        : { productName: product.name, productId: product.id, sku: product.sku, unit: product.stockUnit })}
                    />
                    <span className="table__secondary">{line.productId === '' ? t('analysis.requirement.notLinked') : t('analysis.requirement.linked', { sku: line.sku })}</span>
                  </td>
                  <td><CellInput decimal label={`${row}: ${t('analysis.requirement.quantity')}`} value={line.quantity}
                    error={errorAt(errorPath.requirement(line.id, 'quantity'), line.quantity)} onChange={(quantity) => update(line.id, { quantity })} /></td>
                  <td><UnitCell label={`${row}: ${t('analysis.requirement.unit')}`} value={line.unit} disabled={line.productId !== ''}
                    error={errorAt(errorPath.requirement(line.id, 'unit'))} onChange={(unit) => update(line.id, { unit })} /></td>
                  <td><button type="button" className="button button--small button--ghost" aria-label={`${row}: ${t('analysis.requirement.remove')}`} onClick={() => remove(line.id)}>
                    {t('analysis.requirement.remove')}</button></td>
                </tr>
              )
            })}</tbody>
          </table></div>
          <div className="form-actions"><span className="form-actions__spacer" />{addButton}</div>
        </>
      )}
    </section>
  )
}
