/** The list of one kind of document: search, a status filter that opens on what is still in progress, and a table. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SupportedLocale } from '../../i18n'
import { EmptyState } from '../../ui/Feedback'
import { FailureBanner, LoadingCard } from './DocumentParts'
import { matchesSearch } from './masterData'
import { PageHeading, ResultCount, SearchInput } from './MasterDataPage'
import { Select } from '../../ui/Select'
import type { Loaded } from './useDocuments'
import type { Progress } from '../../cloud'
import { openRow } from './openRow'

export interface Column<T> {
  readonly header: string
  readonly numeric?: boolean
  readonly cell: (row: T) => ReactNode
}

export function DocumentList<T extends { readonly id: string; readonly createdAt?: string }>({
  title, subtitle, emptyTitle, emptyBody, action, notice, list, columns, searchFields, statuses, statusOf, openStatuses, statusLabel, locale,
}: {
  readonly title: string
  readonly subtitle: string
  readonly emptyTitle: string
  readonly emptyBody: string
  readonly action?: ReactNode
  readonly notice?: ReactNode
  readonly list: Loaded<readonly T[]>
  readonly columns: readonly Column<T>[]
  readonly searchFields: (row: T) => readonly (string | undefined)[]
  readonly statuses?: readonly string[]
  readonly statusOf?: (row: T) => string
  /** The statuses that still need someone's attention: what the list shows first. */
  readonly openStatuses?: readonly string[]
  readonly statusLabel?: (status: string) => string
  readonly locale: SupportedLocale
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState(openStatuses === undefined ? 'ALL' : 'OPEN')
  const rows = list.data
  const visible = (rows ?? [])
    .filter((row) => matchesSearch(searchFields(row), search, locale))
    .filter((row) => status === 'ALL' || statusOf === undefined || (status === 'OPEN' ? openStatuses!.includes(statusOf(row)) : statusOf(row) === status))
    .sort((left, right) => (right.createdAt ?? '').localeCompare(left.createdAt ?? ''))

  return (
    <div className="page">
      <PageHeading title={title} subtitle={subtitle} action={rows !== undefined && rows.length > 0 ? action : undefined} />
      {notice}
      <FailureBanner failure={list.failure} onRetry={list.reload} />
      {rows === undefined ? (list.failure === undefined ? <LoadingCard /> : null) : rows.length === 0 ? (
        <div className="card"><EmptyState title={emptyTitle} body={emptyBody} action={action} /></div>
      ) : (
        <section className="card card--plain">
          <div className="toolbar">
            <SearchInput id="document-search" label={t('common.search')} value={search} onChange={setSearch} />
            {statuses === undefined || statusLabel === undefined ? null : (
              <div className="field">
                <label className="visually-hidden" htmlFor="document-status">{t('operations.common.status')}</label>
                <Select id="document-status" value={status} onChange={setStatus} options={[
                  ...(openStatuses === undefined ? [] : [{ value: 'OPEN', label: t('operations.common.open') }]),
                  { value: 'ALL', label: t('operations.common.allStatuses') },
                  ...statuses.map((value) => ({ value, label: statusLabel(value) })),
                ]} />
              </div>
            )}
          </div>
          {visible.length === 0 && status === 'OPEN' && search.trim() === '' ? (
            <EmptyState title={t('operations.common.noneOpen')} body={t('operations.common.noneOpenHint')} action={<button type="button" className="button" onClick={() => setStatus('ALL')}>{t('operations.common.showAll')}</button>} />
          ) : visible.length === 0 ? <EmptyState title={t('list.noResults')} body={t('list.noResultsHint')} /> : (
            <div className="table-wrap"><table className="table table--rows" onClick={openRow}>
              <caption className="visually-hidden">{title}</caption>
              <thead><tr>{columns.map((column) => <th key={column.header} scope="col" className={column.numeric === true ? 'num' : undefined}>{column.header}</th>)}</tr></thead>
              <tbody>{visible.map((row) => (
                <tr key={row.id}>{columns.map((column) => <td key={column.header} className={column.numeric === true ? 'num' : undefined}>{column.cell(row)}</td>)}</tr>
              ))}</tbody>
            </table></div>
          )}
          <div className="card__body"><ResultCount shown={visible.length} total={rows.length} /></div>
        </section>
      )}
    </div>
  )
}

const TONES: Readonly<Record<string, string>> = {
  ORDERED: 'badge--moving', IN_TRANSIT: 'badge--moving', DISPATCHED: 'badge--moving', IN_CUSTOMS: 'badge--attention', ARRIVED: 'badge--attention',
  ACTIVE: 'badge--active', CLOSED: 'badge--active', DELIVERED: 'badge--active', FULFILLED: 'badge--active', CANCELLED: 'badge--cancelled',
}

/** A status as a word. The dot repeats it and never replaces it. */
export function StatusTag({ status, label }: { readonly status: string; readonly label: string }) {
  return <span className={`badge ${TONES[status] ?? 'badge--inactive'}`}>{label}</span>
}

const STEPS: Readonly<Record<Progress, number>> = { NONE: 0, PARTIAL: 1, FULL: 2 }

/** None, part or all of it. Two marks rather than a bar, which would look like a percentage nobody worked out. */
export function ProgressMark({ progress }: { readonly progress: Progress }) {
  const { t } = useTranslation()
  return (
    <span className="progress-mark" data-progress={progress}>
      <span aria-hidden="true">{[1, 2].map((step) => <i key={step} data-filled={STEPS[progress] >= step} />)}</span>
      {t(`operations.common.progress.${progress}`)}
    </span>
  )
}
