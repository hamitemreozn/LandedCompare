/** Pieces every document screen shares: failure and loading states, and table cells. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProductRecord } from '../../cloud'
import { Banner, EmptyState } from '../../ui/Feedback'
import { PageHeading } from './MasterDataPage'
import { productLabel } from './productLabel'
import { errorCodeOf, isStaleWrite, useDataErrorMessage } from './useDataErrorMessage'

export function LoadingCard() {
  const { t } = useTranslation()
  return <div className="card"><p className="card__body text-muted">{t('common.loading')}</p></div>
}

/** A failed read or write, in words, with the code for support and the remedy that fits it. */
export function FailureBanner({ failure, title, onRetry, onReload }: {
  readonly failure: unknown
  readonly title?: string
  readonly onRetry?: () => void
  /** Offered only for a stale write: replaces the form with what is stored. */
  readonly onReload?: () => void
}) {
  const { t } = useTranslation()
  const describeError = useDataErrorMessage()
  if (failure === undefined) return null
  const code = errorCodeOf(failure)
  const stale = isStaleWrite(failure) && onReload !== undefined
  return (
    <Banner
      tone="danger"
      label={title ?? t('common.error')}
      note={code === undefined ? undefined : `${t('boot.errorCode')}: ${code}`}
      actions={stale ? (
        <button type="button" className="button button--small" onClick={onReload}>{t('form.reloadRecord')}</button>
      ) : onRetry === undefined ? undefined : (
        <button type="button" className="button button--small" onClick={onRetry}>{t('common.retry')}</button>
      )}
    >{describeError(failure)}</Banner>
  )
}

/** An address that names a record this company does not have, or whose list has not been read yet. */
export function MissingRecord({ title, href, loading, failure, onRetry }: {
  readonly title: string
  readonly href: string
  readonly loading: boolean
  readonly failure: unknown
  readonly onRetry: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="page">
      <PageHeading title={title} back={{ href, label: t('operations.common.backToList') }} />
      {loading ? <LoadingCard /> : failure !== undefined ? <FailureBanner failure={failure} onRetry={onRetry} /> : (
        <div className="card"><EmptyState title={t('operations.common.notFound')} body={t('operations.common.notFoundHint')} action={<a className="button" href={href}>{t('operations.common.backToList')}</a>} /></div>
      )}
    </div>
  )
}

/** One input inside a table cell. The column heading is visible; the label is for assistive technology. */
export function CellInput({ label, value, onChange, error, decimal, placeholder, disabled, type = 'text' }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly error?: string
  readonly decimal?: boolean
  readonly placeholder?: string
  readonly disabled?: boolean
  readonly type?: 'text' | 'date'
}) {
  const errorId = useId()
  return (
    <>
      <input
        className={decimal === true ? 'input input--decimal' : 'input'}
        type={type}
        inputMode={decimal === true ? 'decimal' : undefined}
        aria-label={label}
        aria-invalid={error !== undefined ? true : undefined}
        aria-describedby={error !== undefined ? errorId : undefined}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {error !== undefined ? <span className="field__error" id={errorId}>{error}</span> : null}
    </>
  )
}

/** A native `<select>` for table cells, where a labelled field would not fit. */
export function CellSelect({ label, value, onChange, options, error, disabled }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly error?: string
  readonly disabled?: boolean
}) {
  const errorId = useId()
  return (
    <>
      <select
        className="select" aria-label={label} value={value} disabled={disabled}
        aria-invalid={error !== undefined ? true : undefined}
        aria-describedby={error !== undefined ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {error !== undefined ? <span className="field__error" id={errorId}>{error}</span> : null}
    </>
  )
}

/**
 * Types to find a product. The text matches a product only when it is one of
 * the suggestions exactly, so a half-typed code never links to anything.
 */
export function ProductInput({ label, text, products, onChange, error, placeholder, disabled }: {
  readonly label: string
  readonly text: string
  readonly products: readonly ProductRecord[]
  readonly onChange: (text: string, product: ProductRecord | undefined) => void
  readonly error?: string
  readonly placeholder?: string
  readonly disabled?: boolean
}) {
  const id = useId()
  return (
    <>
      <input
        className="input" aria-label={label} value={text} list={`${id}-options`} placeholder={placeholder} disabled={disabled} autoComplete="off"
        aria-invalid={error !== undefined ? true : undefined}
        aria-describedby={error !== undefined ? `${id}-error` : undefined}
        onChange={(event) => {
          const next = event.target.value
          const wanted = next.trim()
          onChange(next, products.find((product) => productLabel(product) === wanted || product.sku === wanted))
        }}
      />
      <datalist id={`${id}-options`}>
        {products.filter((product) => product.active).map((product) => <option key={product.id} value={productLabel(product)} />)}
      </datalist>
      {error !== undefined ? <span className="field__error" id={`${id}-error`}>{error}</span> : null}
    </>
  )
}
