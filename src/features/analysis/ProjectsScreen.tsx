/** The project list, and creation. One project is edited at `#/analysis/<id>`. */
import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { hrefFor, hrefForNew } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import { navigateTo } from '../../app/useRoute'
import type { DataGateway, ProjectSummary } from '../../cloud'
import type { SupportedLocale } from '../../i18n'
import { formatInstant } from '../../i18n/format'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { EmptyState, StatusBadge } from '../../ui/Feedback'
import { SelectField, TextAreaField, TextField } from '../../ui/Field'
import { KeepDraft } from '../shared/KeepDraft'
import { currencyOptions } from '../shared/currencies'
import { FailureBanner, LoadingCard } from '../shared/DocumentParts'
import { compareText, compareUpdatedAtDescending, optionalText } from '../shared/masterData'
import { ListToolbar, PageHeading, ResultCount } from '../shared/MasterDataPage'
import { useMasterDataList, type SortComparator } from '../shared/useMasterDataList'
import { newId } from './projectDraft'
import { openRow } from '../shared/openRow'

const SORTS: Readonly<Record<string, SortComparator<ProjectSummary>>> = {
  updated: compareUpdatedAtDescending,
  name: (left, right, locale) => compareText(left.name, right.name, locale),
}
const loadProjects = (gateway: DataGateway, organizationId: string) => gateway.projects.list(organizationId)
const searchFields = (project: ProjectSummary) => [project.name, project.note, project.baseCurrency]

export function ProjectsScreen({ locale, creating }: { readonly locale: SupportedLocale; readonly creating: boolean }) {
  const { t } = useTranslation()
  const { gateway, organization, organizationLocked } = useAppRuntime()
  const [pending, setPending] = useState<ProjectSummary>()
  const [failure, setFailure] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const list = useMasterDataList<ProjectSummary>({ load: loadProjects, searchFields, sorts: SORTS, defaultSort: 'updated', locale })
  const sortOptions = useMemo(() => [
    { id: 'updated', label: t('product.sortByUpdated') }, { id: 'name', label: t('analysis.name') },
  ], [t])
  const cancelPending = useCallback(() => setPending(undefined), [])

  const changeActive = async () => {
    if (pending === undefined) return
    setBusy(true)
    try {
      await gateway.projects.setActive(organization.id, pending.id, pending.version, !pending.active)
      setFailure(undefined)
      await list.reload()
    } catch (cause) {
      setFailure(cause)
    } finally {
      setPending(undefined)
      setBusy(false)
    }
  }

  const newButton = (
    <button type="button" className="button button--primary" disabled={organizationLocked} onClick={() => navigateTo(hrefForNew('analysis'))}>{t('analysis.newProject')}</button>
  )
  if (creating) {
    return (
      <div className="page">
        <PageHeading title={t('analysis.newProject')} back={{ href: hrefFor('analysis'), label: t('analysis.backToList') }} />
        <NewProjectForm locale={locale} onCancel={() => navigateTo(hrefFor('analysis'))} />
      </div>
    )
  }

  return (
    <div className="page">
      <PageHeading title={t('analysis.title')} subtitle={t('analysis.subtitle')} action={list.all.length > 0 ? newButton : undefined} />
      {list.status === 'ERROR' ? <FailureBanner failure={list.loadError} onRetry={() => void list.reload()} /> : null}
      <FailureBanner failure={failure} title={t('form.saveFailed')} />
      {list.status === 'LOADING' ? <LoadingCard /> : list.status === 'READY' && list.all.length === 0 ? (
        <div className="card"><EmptyState title={t('analysis.emptyTitle')} body={t('analysis.emptyBody')} action={newButton} /></div>
      ) : list.all.length === 0 ? null : (
        <section className="card card--plain">
          <ListToolbar
            search={list.search} onSearchChange={list.setSearch} filter={list.filter} onFilterChange={list.setFilter}
            sort={list.sort} onSortChange={list.setSort} sortOptions={sortOptions} searchLabel={t('common.search')}
          />
          {list.visible.length === 0 ? <EmptyState title={t('list.noResults')} body={t('list.noResultsHint')} /> : (
            <>
              <div className="table-wrap"><table className="table table--rows" onClick={openRow}>
                <caption className="visually-hidden">{t('analysis.title')}</caption>
                <thead><tr>
                  <th scope="col">{t('analysis.name')}</th><th scope="col">{t('analysis.contents')}</th><th scope="col">{t('analysis.baseCurrency')}</th>
                  <th scope="col">{t('form.updatedAt')}</th><th scope="col">{t('common.status')}</th><th scope="col">{t('common.actions')}</th>
                </tr></thead>
                <tbody>{list.visible.map((project) => (
                  <tr key={project.id} data-inactive={!project.active}>
                    <td><a className="table__primary" href={hrefFor('analysis', project.id)}>{project.name}</a>
                      {project.note === undefined ? null : <span className="table__secondary">{project.note}</span>}</td>
                    <td className="text-muted">{t('analysis.counts', { requirements: project.requirementCount, suppliers: project.supplierCount, quotes: project.quoteCount })}</td>
                    <td className="table__mono">{project.baseCurrency}</td>
                    <td className="text-muted">{formatInstant(project.updatedAt, locale)}</td>
                    <td><StatusBadge active={project.active} activeLabel={t('common.active')} inactiveLabel={t('common.inactive')} /></td>
                    <td><div className="table__actions">
                      <a className="button button--small" href={hrefFor('analysis', project.id)}>{t('analysis.open')}</a>
                      <button type="button" className="button button--small button--ghost" disabled={organizationLocked} onClick={() => setPending(project)}>
                        {project.active ? t('lifecycle.deactivate') : t('lifecycle.activate')}
                      </button>
                    </div></td>
                  </tr>
                ))}</tbody>
              </table></div>
              <div className="card__body"><ResultCount shown={list.visible.length} total={list.all.length} /></div>
            </>
          )}
        </section>
      )}
      {pending === undefined ? null : (
        <ConfirmDialog
          title={t(pending.active ? 'lifecycle.deactivateTitle' : 'lifecycle.activateTitle', { name: pending.name })}
          body={t(pending.active ? 'lifecycle.deactivateBody' : 'lifecycle.activateBody')}
          note={pending.active ? t('lifecycle.notADeletion') : undefined}
          confirmLabel={t(pending.active ? 'lifecycle.deactivate' : 'lifecycle.activate')} cancelLabel={t('common.cancel')}
          busy={busy} onConfirm={() => void changeActive()} onCancel={cancelPending}
        />
      )}
    </div>
  )
}

function NewProjectForm({ locale, onCancel }: { readonly locale: SupportedLocale; readonly onCancel: () => void }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  // One id per form: a retry after a lost answer cannot create a second project.
  const [id] = useState(newId)
  const [name, setName] = useState('')
  const [baseCurrency, setBaseCurrency] = useState('USD')
  const [note, setNote] = useState('')
  const [nameError, setNameError] = useState<string>()
  const [failure, setFailure] = useState<unknown>()
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() === '') return setNameError(t('form.requiredField'))
    setBusy(true)
    try {
      const project = await gateway.projects.create(organization.id, { id, name: name.trim(), baseCurrency, note: optionalText(note) })
      navigateTo(hrefFor('analysis', project.id))
    } catch (cause) {
      setFailure(cause)
      setBusy(false)
    }
  }

  return (
    <form className="card" noValidate onSubmit={(event) => void submit(event)}>
      <KeepDraft draft={[name, baseCurrency, note]} />
      <div className="card__body">
        <FailureBanner failure={failure} title={t('form.saveFailed')} />
        <div className="form-grid">
          <TextField label={t('analysis.name')} placeholder={t('analysis.namePlaceholder')} required autoFocus value={name} error={nameError}
            onChange={(value) => { setName(value); setNameError(undefined) }} />
          <SelectField label={t('analysis.baseCurrency')} hint={t('analysis.baseCurrencyHint')} value={baseCurrency} onChange={setBaseCurrency} options={currencyOptions(locale)} />
          <TextAreaField label={t('analysis.note')} wide rows={2} value={note} onChange={setNote} />
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="button" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="button button--primary" disabled={busy}>{busy ? t('common.saving') : t('analysis.create')}</button>
      </div>
    </form>
  )
}
