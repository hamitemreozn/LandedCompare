import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../ui/ConfirmDialog'

/** A button that asks before it acts. */
export function ConfirmButton({ label, title, body, onConfirm, primary, small, disabled, ariaLabel }: {
  readonly label: string
  readonly title: string
  readonly body: string
  readonly onConfirm: () => void
  readonly primary?: boolean
  readonly small?: boolean
  readonly disabled?: boolean
  readonly ariaLabel?: string
}) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(false)
  const cancel = useCallback(() => setAsking(false), [])
  return (
    <>
      <button type="button" className={`button${primary === true ? ' button--primary' : ''}${small === true ? ' button--small' : ''}`} aria-label={ariaLabel} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>
      {asking ? <ConfirmDialog title={title} body={body} confirmLabel={label} cancelLabel={t('common.cancel')} onConfirm={() => { setAsking(false); onConfirm() }} onCancel={cancel} /> : null}
    </>
  )
}
