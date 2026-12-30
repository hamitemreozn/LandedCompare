/**
 * Saving, always in reach: it appears with the first change and floats at the
 * foot of the page until the change is stored. A new document has it from the
 * start, together with the way out.
 */
import { useTranslation } from 'react-i18next'

export function SaveBar({ text, busy, disabled, onSave, onCancel, saveLabel }: {
  readonly text: string
  readonly busy: boolean
  readonly disabled?: boolean
  readonly onSave: () => void
  readonly onCancel?: () => void
  readonly saveLabel?: string
}) {
  const { t } = useTranslation()
  return (
    <div className="save-bar">
      <p className="save-bar__text" role="status">{text}</p>
      <div className="row">
        {onCancel === undefined ? null : <button type="button" className="button button--ghost" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>}
        <button type="button" className="button button--primary" disabled={busy || disabled === true} onClick={onSave}>{busy ? t('common.saving') : saveLabel ?? t('common.save')}</button>
      </div>
    </div>
  )
}
