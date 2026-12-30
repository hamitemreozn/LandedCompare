/**
 * The comparison, shown. Every figure comes from the engine's result; this
 * component formats and never adds two amounts together.
 *
 * It says which total is lowest. It never says which supplier to choose.
 */
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { ComparisonInsight } from '../../comparison/ComparisonInsights'
import type { SupplierComparisonEntry } from '../../comparison/SupplierComparison'
import type { ProjectDocument } from '../../cloud'
import type { Money } from '../../domain/monetary/Money'
import { parseExactDecimal } from '../../domain/monetary/decimal'
import type { SupportedLocale } from '../../i18n'
import { COMPARISON_INSIGHT_TRANSLATION_KEY, SUPPLIER_ISSUE_TRANSLATION_KEY, SUPPLIER_WARNING_TRANSLATION_KEY } from '../../i18n/engineText'
import { Banner, EmptyState } from '../../ui/Feedback'
import { formatAmount, formatExact, formatPercent } from '../shared/exactFormat'
import { FailureBanner } from '../shared/DocumentParts'
import { unitLabel } from '../shared/units'
import { useAction } from '../shared/useDocuments'
import { compareProject } from './comparison'
import { orderFromComparison, orderObstacle } from './orderFromComparison'
import type { DraftReading } from './projectDraft'
import type { ProjectReferences } from './projectReferences'

const NOT_COMPARABLE = ['NO_SUPPLIERS', 'EMPTY_REQUIREMENTS']
const EXPLAINED_ERRORS = ['MissingExchangeRateError', 'InvalidDiscountError', 'DiscountAllocationValidationError', 'PrecisionEnvelopeExceededError']

export function ComparisonSection({ reading, dirty, project, references, locale }: {
  readonly reading: DraftReading
  readonly dirty: boolean
  readonly project: ProjectDocument
  readonly references: ProjectReferences
  readonly locale: SupportedLocale
}) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const [open, setOpen] = useState<string>()
  const action = useAction()
  const errorCount = Object.keys(reading.errors).length
  const names = useMemo(() => new Map(references.suppliers.map((supplier) => [supplier.id, supplier.displayName])), [references.suppliers])
  const nameOf = (id: string) => names.get(id) ?? id
  const outcome = useMemo(
    () => (errorCount > 0 ? undefined : compareProject(reading.content, (id) => names.get(id) ?? id)),
    [errorCount, reading.content, names],
  )

  if (outcome === undefined) return <Banner tone="warning" label={t('common.warning')}>{t('analysis.result.invalidDraft', { count: errorCount })}</Banner>
  if (outcome.kind === 'NOT_COMPARABLE') {
    return (
      <div className="card"><EmptyState title={t('analysis.result.title')}
        body={t(`analysis.notComparable.${NOT_COMPARABLE.includes(outcome.reason) ? outcome.reason : 'OTHER'}`)} /></div>
    )
  }

  const { result } = outcome
  const money = (amount: Money | undefined) => (amount === undefined ? '—' : formatAmount(amount.toDecimalString(), amount.currency, locale, result.minorUnit))
  const productOf = (requirementId: string) => reading.content.requirements.find((line) => line.id === requirementId)?.productName ?? requirementId
  const additional = (entry: SupplierComparisonEntry) =>
    (entry.rankingAmount === undefined || entry.costResult === undefined ? undefined : entry.rankingAmount.subtract(entry.costResult.settledMerchandiseTotal))
  // The engine answers in the project's order; a result reads best cheapest first.
  const ordered = [...result.supplierResults].sort((left, right) => (left.rank ?? Number.MAX_SAFE_INTEGER) - (right.rank ?? Number.MAX_SAFE_INTEGER))
  const verdictOf = (insight: ComparisonInsight) => ['LOWEST_CALCULATED_LANDED_COST', 'ONLY_COMPARABLE_SUPPLIER', 'TIED_LOWEST_CALCULATED_LANDED_COST'].includes(insight.code)
  const say = (insight: ComparisonInsight) => insightText(insight, t, nameOf, money)
  // What the comparison found is the headline; what to watch out for follows it.
  const verdict = result.insights.filter(verdictOf).map(say)[0]
  const insights = result.insights.filter((insight) => !verdictOf(insight)).map(say).filter((text) => text !== undefined)

  const obstacle = orderObstacle(project, references.products, dirty)
  const createOrder = (entry: SupplierComparisonEntry) => action.run(async () => {
    const order = orderFromComparison(project, entry, ordered.filter((candidate) => candidate.status === 'COMPLETE').length, new Date().toISOString())
    const stored = await gateway.operations.createPurchaseOrder(organization.id, crypto.randomUUID(), order.fields, order.lines, order.analysisRef)
    navigateTo(hrefFor('purchases', stored.id))
  })

  return (
    <section className="card">
      <div className="card__body">
        {dirty ? <Banner tone="info" label={t('analysis.unsaved')}>{t('analysis.result.draftNotice')}</Banner> : null}
        <FailureBanner failure={action.failure} />
        <div className="stack">
          <h2 className="verdict">{verdict ?? t('analysis.result.title')}</h2>
          <LandedBars entries={ordered} lowestIds={result.lowestSupplierIds} nameOf={nameOf} money={money} additional={additional} />
        </div>
        {insights.length === 0 ? null : (
          <div><h3 className="card__title">{t('analysis.result.insights')}</h3><ul className="plain-list">{insights.map((text) => <li key={text}>{text}</li>)}</ul></div>
        )}
        <p className="text-sm text-muted">{t('analysis.result.hint')}{obstacle === undefined || obstacle === 'saveFirst' ? null : ` ${t(`analysis.result.${obstacle}`)}`}</p>
      </div>
      <div className="table-wrap"><table className="table table--figures table--ranked">
        <caption className="visually-hidden">{t('analysis.result.title')}</caption>
        <thead><tr>
          <th scope="col">{t('analysis.result.rank')}</th><th scope="col">{t('analysis.result.supplier')}</th>
          <th scope="col" className="num">{t('analysis.result.merchandise')}</th><th scope="col" className="num">{t('analysis.result.additional')}</th>
          <th scope="col" className="num">{t('analysis.result.landed')}</th><th scope="col" className="num">{t('analysis.result.difference')}</th>
          <th scope="col">{t('common.actions')}</th>
        </tr></thead>
        <tbody>{ordered.map((entry) => {
          const lowest = result.lowestSupplierIds.includes(entry.supplierId)
          const expanded = open === entry.supplierId
          return (
            <Fragment key={entry.supplierId}>
              <tr data-lowest={lowest}>
                <td>{entry.rank ?? '—'}</td>
                <td><span className="table__primary">{nameOf(entry.supplierId)}</span>
                  {entry.status === 'COMPLETE' ? null : <span className="badge badge--inactive">{t(`analysis.result.statuses.${entry.status}`)}</span>}
                  <IssueText entry={entry} productOf={productOf} /></td>
                <td className="num">{money(entry.costResult?.settledMerchandiseTotal)}</td>
                <td className="num">{money(additional(entry))}</td>
                <td className="num"><strong>{money(entry.rankingAmount)}</strong></td>
                <td className="num">{lowest ? t('analysis.result.lowest') : entry.differenceFromLowest === undefined ? '—' : (
                  <>{money(entry.differenceFromLowest)}{entry.percentageDifferenceFromLowest === undefined ? null
                    : <span className="table__secondary">{formatPercent(entry.percentageDifferenceFromLowest.toDecimalString(), locale)}</span>}</>
                )}</td>
                <td>{entry.status === 'COMPLETE' ? (
                  <div className="table__actions">
                  <button type="button" className="button button--small" aria-expanded={expanded} aria-label={`${nameOf(entry.supplierId)}: ${t('analysis.result.details')}`}
                    onClick={() => setOpen(expanded ? undefined : entry.supplierId)}>{t(expanded ? 'analysis.result.hideDetails' : 'analysis.result.details')}</button>
                  <button type="button" className="button button--small button--lead" disabled={obstacle !== undefined || action.busy || organizationLocked} title={obstacle === undefined ? undefined : t(`analysis.result.${obstacle}`)}
                    aria-label={`${nameOf(entry.supplierId)}: ${t('analysis.result.createOrder')}`} onClick={() => createOrder(entry)}>{t('analysis.result.createOrder')}</button>
                  </div>
                ) : null}</td>
              </tr>
              {expanded ? (
                <tr className="table__detail"><td colSpan={7}><SupplierBreakdown entry={entry} name={nameOf(entry.supplierId)} productOf={productOf} money={money} locale={locale} minorUnit={result.minorUnit} /></td></tr>
              ) : null}
            </Fragment>
          )
        })}</tbody>
      </table></div>
    </section>
  )
}

/**
 * What each quote really costs: the price it shows, and the part it does not.
 *
 * The bars are drawn from the same figures as the table below and carry them
 * as text; nothing is only in the picture. A net discount has no part of its
 * own to draw, so the bar is simply as long as the total.
 */
function LandedBars({ entries, lowestIds, nameOf, money, additional }: {
  readonly entries: readonly SupplierComparisonEntry[]
  readonly lowestIds: readonly string[]
  readonly nameOf: (id: string) => string
  readonly money: (amount: Money | undefined) => string
  readonly additional: (entry: SupplierComparisonEntry) => Money | undefined
}) {
  const { t } = useTranslation()
  const bars = entries.flatMap((entry) => (entry.rankingAmount === undefined || entry.costResult === undefined ? [] : [{
    id: entry.supplierId, total: entry.rankingAmount, goods: entry.costResult.settledMerchandiseTotal, extra: additional(entry)!,
    difference: lowestIds.includes(entry.supplierId) ? undefined : entry.differenceFromLowest,
  }]))
  const size = (amount: Money) => parseExactDecimal(amount.toDecimalString())
  const longest = bars.reduce((most, bar) => (size(bar.total).gt(most) ? size(bar.total) : most), parseExactDecimal('0'))
  if (bars.length === 0 || longest.isZero()) return null
  const share = (amount: Money) => `${size(amount).div(longest).times(100).toNumber()}%`
  return (
    <>
      <ul className="landed">
        {bars.map((bar) => {
          const added = size(bar.extra).gt(0)
          return (
            <li key={bar.id} data-lowest={bar.difference === undefined}>
              <p className="landed__head"><span className="landed__name">{nameOf(bar.id)}</span><span className="landed__total">{money(bar.total)}</span></p>
              <div className="landed__bar" aria-hidden="true">
                <span className="landed__goods" data-alone={!added} style={{ width: share(added ? bar.goods : bar.total) }} />
                {added ? <span className="landed__extra" style={{ width: share(bar.extra) }} /> : null}
              </div>
              <p className="landed__note">{t(size(bar.extra).isNegative() ? 'analysis.result.barDiscount' : 'analysis.result.barParts', { goods: money(bar.goods), extra: money(bar.extra) })}
                {bar.difference === undefined ? null : ` · ${t('analysis.result.barDifference', { amount: money(bar.difference) })}`}</p>
            </li>
          )
        })}
      </ul>
      <p className="landed__key" aria-hidden="true"><span><i className="landed__goods" data-alone />{t('analysis.result.merchandise')}</span><span><i className="landed__extra" />{t('analysis.result.additional')}</span></p>
    </>
  )
}

function IssueText({ entry, productOf }: { readonly entry: SupplierComparisonEntry; readonly productOf: (id: string) => string }) {
  const { t } = useTranslation()
  const texts = [
    ...entry.issues.map((issue) => {
      if (issue.code === 'MISSING_REQUIRED_ITEMS') return t('analysis.result.missingItems', { items: (entry.missingRequirementIds ?? []).map(productOf).join(', ') })
      if (issue.code !== 'CALCULATION_ERROR') return t(SUPPLIER_ISSUE_TRANSLATION_KEY[issue.code])
      const name = issue.message.split(':', 1)[0]!
      return t(`analysis.calculationError.${EXPLAINED_ERRORS.includes(name) ? name : 'OTHER'}`)
    }),
    ...entry.warnings.map((warning) => t(SUPPLIER_WARNING_TRANSLATION_KEY[warning.code])),
  ]
  return <>{texts.map((text) => <span key={text} className="table__secondary">{text}</span>)}</>
}

function SupplierBreakdown({ entry, name, productOf, money, locale, minorUnit }: {
  readonly entry: SupplierComparisonEntry
  readonly name: string
  readonly productOf: (id: string) => string
  readonly money: (amount: Money | undefined) => string
  readonly locale: SupportedLocale
  readonly minorUnit: number
}) {
  const { t } = useTranslation()
  return (
    <div className="stack">
      <h3 className="card__title">{t('analysis.result.detailsFor', { supplier: name })}</h3>
      <dl className="ledger">
        <div><dt>{t('analysis.result.merchandise')}</dt><dd>{money(entry.costResult?.settledMerchandiseTotal)}</dd></div>
        {entry.costResult?.entries.map((cost) => (
          <div key={cost.id} data-muted={!cost.contributes}>
            <dt>{t(`analysis.cost.kinds.${cost.kind}`)} · {t(`analysis.cost.categories.${cost.category}`)}{cost.label === undefined ? '' : ` · ${cost.label}`}
              {cost.percentageRate === undefined ? null
                : <span className="table__secondary">{t('analysis.result.percentOf', { rate: formatExact(cost.percentageRate, locale), base: t(`analysis.cost.bases.${cost.percentageBase}`) })}</span>}
              {cost.exclusionReason === undefined ? null
                : <span className="table__secondary">{t(cost.exclusionReason === 'ALREADY_INCLUDED_IN_QUOTE' ? 'analysis.result.includedNote' : 'analysis.result.ignoredNote')}</span>}</dt>
            <dd>{cost.contributes ? money(cost.settledEffect) : '—'}</dd>
          </div>
        ))}
        <div className="ledger__total"><dt>{t('analysis.result.landed')}</dt><dd>{money(entry.rankingAmount)}</dd></div>
      </dl>
      <div className="table-wrap"><table className="table table--figures">
        <caption className="visually-hidden">{name}: {t('analysis.result.lines')}</caption>
        <thead><tr>
          <th scope="col">{t('analysis.requirement.product')}</th><th scope="col" className="num">{t('analysis.requirement.quantity')}</th>
          <th scope="col" className="num">{t('analysis.result.ordered')}</th><th scope="col" className="num">{t('analysis.result.unitPrice')}</th>
          <th scope="col" className="num">{t('analysis.result.merchandise')}</th><th scope="col" className="num">{t('analysis.result.allocated')}</th>
          <th scope="col" className="num">{t('analysis.result.lineLanded')}</th>
        </tr></thead>
        <tbody>{entry.lines?.map((line) => {
          const unit = unitLabel(line.comparisonUnit, t)
          // The engine reports that a pack size exists; it is worth a note only when it changed the quantity.
          const asked = line.moq === undefined ? line.requiredQuantity : line.requiredQuantity.max(line.moq)
          const roundedUp = line.packApplied && line.resolvedQuantity.compareTo(asked) > 0
          return (
            <tr key={line.requirementId}>
              <td className="table__primary">{productOf(line.requirementId)}</td>
              <td className="num">{formatExact(line.requiredQuantity.toDecimalString(), locale)} {unit}</td>
              <td className="num">{formatExact(line.resolvedQuantity.toDecimalString(), locale)} {unit}
                {line.excessQuantity.isZero() ? null : <span className="table__secondary">{t('analysis.result.excess')}: {formatExact(line.excessQuantity.toDecimalString(), locale)} {unit}</span>}
                {line.moqApplied ? <span className="table__secondary">{t('analysis.result.moqApplied')}</span> : null}
                {roundedUp ? <span className="table__secondary">{t('analysis.result.packApplied')}</span> : null}</td>
              <td className="num">{formatAmount(line.quotedUnitPrice.toDecimalString(), line.quotedUnitPrice.currency, locale, minorUnit)}
                <span className="table__secondary">/ {unitLabel(line.quotedUnit, t)}</span></td>
              <td className="num">{money(line.settledMerchandiseValue)}</td>
              <td className="num">{money(line.allocatedCostTotal)}</td>
              <td className="num">{money(line.settledLandedValue)}</td>
            </tr>
          )
        })}</tbody>
      </table></div>
    </div>
  )
}

function insightText(
  insight: ComparisonInsight, t: (key: string, values?: Record<string, unknown>) => string,
  nameOf: (id: string) => string, money: (amount: Money) => string,
): string | undefined {
  switch (insight.code) {
    case 'LOWEST_CALCULATED_LANDED_COST': return t('analysis.result.insightLowest', { supplier: nameOf(insight.supplierId), amount: money(insight.rankingAmount) })
    case 'ONLY_COMPARABLE_SUPPLIER': return t('analysis.result.insightOnly', { supplier: nameOf(insight.supplierId), amount: money(insight.rankingAmount) })
    case 'TIED_LOWEST_CALCULATED_LANDED_COST': return t('analysis.result.insightTied', { count: insight.supplierIds.length, amount: money(insight.rankingAmount) })
    case 'INCOMPLETE_QUOTE': case 'INVALID_QUOTE': return undefined // Said on the supplier's own row.
    default: return t(COMPARISON_INSIGHT_TRANSLATION_KEY[insight.code])
  }
}
