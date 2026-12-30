/**
 * One project: requirements, quotes, costs and rates, and the comparison.
 *
 * The four sections edit one draft and are saved together, because the server
 * stores one aggregate with one version. The comparison is recomputed from
 * the draft on every change, so what-if questions are answered without saving.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import type { ProjectDocument, SupplierRecord } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { Banner } from '../../ui/Feedback'
import { Icons } from '../../ui/icons'
import { SelectField, TextAreaField, TextField } from '../../ui/Field'
import { currencyOptions, suggestedMinorUnit } from '../shared/currencies'
import { FailureBanner, LoadingCard } from '../shared/DocumentParts'
import { PageHeading } from '../shared/MasterDataPage'
import { SaveBar } from '../shared/SaveBar'
import { useUnsavedGuard } from '../shared/useUnsavedGuard'
import { ComparisonSection } from './ComparisonSection'
import { CostsSection } from './CostsSection'
import {
  BUILT_IN_CURRENCIES, draftFromProject, readDraft, relocaliseDraft, sectionOfError, type ProjectDraft, type ProjectSection,
} from './projectDraft'
import { useProjectReferences, type ProjectReferences } from './projectReferences'
import { QuotesSection } from './QuotesSection'
import { RequirementsSection } from './RequirementsSection'

type Tab = ProjectSection | 'comparison'
const TABS: readonly Tab[] = ['requirements', 'quotes', 'costs', 'comparison']

export interface SectionProps {
  readonly draft: ProjectDraft
  readonly change: (update: (draft: ProjectDraft) => ProjectDraft) => void
  readonly references: ProjectReferences
  /** A supplier created from inside the project. */
  readonly onSupplierAdded: (supplier: SupplierRecord) => void
  /** The message for a field, already translated, or undefined. */
  readonly errorAt: (path: string, typed?: string) => string | undefined
  readonly locale: SupportedLocale
}

export function ProjectEditor({ projectId, locale }: { readonly projectId: string; readonly locale: SupportedLocale }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const [project, setProject] = useState<ProjectDocument>()
  const [failure, setFailure] = useState<unknown>()
  // Held here, above the keyed form, so saving — which rebuilds the form — keeps the user's place.
  const [tab, setTab] = useState<Tab>()
  const { references, failure: referenceFailure, reload: reloadReferences, addSupplier } = useProjectReferences()

  const load = useCallback(() => {
    gateway.projects.read(organization.id, projectId).then((loaded) => { setProject(loaded); setFailure(undefined) }, setFailure)
  }, [gateway, organization.id, projectId])
  useEffect(load, [load])

  if (project === undefined || references === undefined) {
    const problem = failure ?? referenceFailure
    return (
      <div className="page">
        <PageHeading title={t('analysis.one')} back={{ href: hrefFor('analysis'), label: t('analysis.backToList') }} />
        {problem === undefined ? <LoadingCard /> : <FailureBanner failure={problem} onRetry={() => { load(); reloadReferences() }} />}
      </div>
    )
  }
  // Keyed by version: a saved or reloaded project starts a fresh form from the stored truth.
  return (
    <LoadedProject
      key={`${project.id}:${project.version}`} project={project} references={references} locale={locale}
      tab={tab ?? (project.quoteCount > 0 ? 'comparison' : 'requirements')} onTab={setTab} onSupplierAdded={addSupplier} onStored={setProject} onReload={load}
    />
  )
}

function LoadedProject({ project, references, locale, tab, onTab, onSupplierAdded, onStored, onReload }: {
  readonly project: ProjectDocument
  readonly references: ProjectReferences
  readonly locale: SupportedLocale
  readonly tab: Tab
  readonly onTab: (tab: Tab) => void
  readonly onSupplierAdded: (supplier: SupplierRecord) => void
  readonly onStored: (project: ProjectDocument) => void
  readonly onReload: () => void
}) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const [draft, setDraft] = useState(() => draftFromProject(project, locale))
  const [baseline, setBaseline] = useState(draft)
  const [attempted, setAttempted] = useState(false)
  const [failure, setFailure] = useState<unknown>()
  const [busy, setBusy] = useState(false)

  const draftLocale = useRef(locale)
  useEffect(() => {
    const previous = draftLocale.current
    if (previous === locale) return
    draftLocale.current = locale
    setDraft((current) => relocaliseDraft(current, previous, locale))
    setBaseline((current) => relocaliseDraft(current, previous, locale))
  }, [locale])

  const reading = useMemo(() => readDraft(draft, locale), [draft, locale])
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(baseline), [draft, baseline])
  const guard = useUnsavedGuard(dirty)
  const errorPaths = Object.keys(reading.errors)

  // An empty required field is only an error once saving was tried; a value
  // that cannot be read is worth saying straight away.
  const errorAt = (path: string, typed?: string): string | undefined => {
    const key = reading.errors[path]
    return key === undefined || (!attempted && key === 'form.requiredField') ? undefined : t(key, { value: typed })
  }

  const save = async () => {
    setAttempted(true)
    const first = errorPaths[0]
    if (first !== undefined) {
      const section = sectionOfError(first)
      if (section !== 'header') onTab(section)
      return
    }
    setBusy(true)
    try {
      onStored(await gateway.projects.save(organization.id, project.id, project.version, reading.content))
    } catch (cause) {
      setFailure(cause)
      setBusy(false)
    }
  }

  const { requirements, quotes, additionalCosts, exchangeRates } = reading.content
  const priced = quotes.filter((quote) => quote.items.length > 0).length
  const filled = (count: number, note: string) => ({ done: count > 0, note: count > 0 ? note : t('analysis.tabs.todo') })
  const progress: Readonly<Record<Tab, { readonly done: boolean; readonly note: string }>> = {
    requirements: filled(requirements.length, t('analysis.tabs.requirementsNote', { count: requirements.length })),
    quotes: filled(priced, t('analysis.tabs.quotesNote', { count: priced })),
    costs: filled(additionalCosts.length + exchangeRates.length, t('analysis.tabs.costsNote', { costs: additionalCosts.length, rates: exchangeRates.length })),
    comparison: { done: false, note: t('analysis.tabs.comparisonNote') },
  }

  const section: SectionProps = { draft, change: setDraft, references, onSupplierAdded, errorAt, locale }
  const customCurrency = !(BUILT_IN_CURRENCIES as readonly string[]).includes(draft.baseCurrency)

  return (
    <div className="page">
      <PageHeading title={project.name} subtitle={dirty ? undefined : t('analysis.saved')} back={{ href: hrefFor('analysis'), label: t('analysis.backToList') }} />

      <FailureBanner failure={failure} title={t('form.saveFailed')} onReload={onReload} />
      {attempted && errorPaths.length > 0 ? <Banner tone="danger" label={t('form.saveFailed')}>{t('analysis.fixErrors', { count: errorPaths.length })}</Banner> : null}
      {project.active ? null : <Banner tone="info" label={t('common.inactive')}>{t('analysis.inactiveProject')}</Banner>}

      <details className="disclosure" open={(attempted && errorPaths.some((path) => sectionOfError(path) === 'header')) || undefined}>
        <summary>{t('analysis.tabs.settings')} <span className="text-muted">{draft.baseCurrency}</span></summary>
        <div className="form-grid">
        <TextField label={t('analysis.name')} required value={draft.name} error={errorAt('name')} onChange={(name) => setDraft((current) => ({ ...current, name }))} />
        <SelectField
          label={t('analysis.baseCurrency')} hint={t('analysis.baseCurrencyHint')} value={draft.baseCurrency} options={currencyOptions(locale, draft.baseCurrency)}
          // A rate is "how many of the base currency"; it means nothing for another one.
          onChange={(baseCurrency) => setDraft((current) => ({ ...current, baseCurrency, baseMinorUnit: suggestedMinorUnit(baseCurrency), rates: {} }))}
        />
        {customCurrency ? (
          <TextField label={t('analysis.baseMinorUnit')} hint={t('analysis.baseMinorUnitHint')} required inputMode="decimal" value={draft.baseMinorUnit}
            error={errorAt('baseMinorUnit')} onChange={(baseMinorUnit) => setDraft((current) => ({ ...current, baseMinorUnit }))} />
        ) : null}
        <TextAreaField label={t('analysis.note')} rows={1} value={draft.note} onChange={(note) => setDraft((current) => ({ ...current, note }))} />
        </div>
      </details>

      <div className="steps" role="group" aria-label={t('analysis.tabs.label')}>
        {TABS.map((candidate, index) => (
          <button key={candidate} type="button" className="steps__option" aria-pressed={tab === candidate} data-done={progress[candidate].done} onClick={() => onTab(candidate)}>
            <span className="steps__number" aria-hidden="true">{progress[candidate].done ? <Icons.check size={15} strokeWidth={2.5} /> : index + 1}</span>
            <span className="steps__label">{t(`analysis.tabs.${candidate}`)}</span>{' '}
            <span className="steps__note">{progress[candidate].note}</span>
          </button>
        ))}
      </div>

      {tab === 'requirements' ? <RequirementsSection {...section} />
        : tab === 'quotes' ? <QuotesSection {...section} />
          : tab === 'costs' ? <CostsSection {...section} />
            : <ComparisonSection reading={reading} dirty={dirty} project={project} references={references} locale={locale} />}
      {dirty ? <SaveBar text={t('analysis.unsaved')} busy={busy} disabled={organizationLocked} onSave={() => void save()} /> : null}
      {guard.dialog}
    </div>
  )
}
