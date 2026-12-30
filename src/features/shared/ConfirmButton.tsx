import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../ui/ConfirmDialog'

/** A button that asks before it acts. */
export function ConfirmButton({ label, title, body, onConfirm, primary, danger, small, disabled, ariaLabel }: {
  readonly label: string
  readonly title: string
  readonly body: string
  readonly onConfirm: () => void
  readonly primary?: boolean
  /** For what ends a document or takes something back. */
  readonly danger?: boolean
  readonly small?: boolean
  readonly disabled?: boolean
  readonly ariaLabel?: string
}) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(false)
  const cancel = useCallback(() => setAsking(false), [])
  return (
    <>
      <button type="button" className={`button${primary === true ? ' button--primary' : ''}${danger === true ? ' button--danger' : ''}${small === true ? ' button--small' : ''}`} aria-label={ariaLabel} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>
      {asking ? <ConfirmDialog title={title} body={body} confirmLabel={label} cancelLabel={t('common.cancel')} onConfirm={() => { setAsking(false); onConfirm() }} onCancel={cancel} /> : null}
    </>
  )
}
