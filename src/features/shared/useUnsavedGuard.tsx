import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { blockNavigation, navigateTo } from '../../app/useRoute'
import { ConfirmDialog } from '../../ui/ConfirmDialog'

/**
 * Stops a half-edited form from vanishing: in-app links ask first, and the
 * browser asks before closing or reloading the tab.
 */
export function useUnsavedGuard(dirty: boolean): { readonly dialog: ReactNode; readonly leave: (href: string) => void } {
  const { t } = useTranslation()
  const [target, setTarget] = useState<string>()

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#/"]') : null
      // Already stopped: another form on the page is asking.
      if (link === null || event.ctrlKey || event.metaKey || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      setTarget(link.getAttribute('href') ?? undefined)
    }
    const unblock = blockNavigation(setTarget)
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      unblock()
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty])

  const cancel = useCallback(() => setTarget(undefined), [])
  return {
    leave: (href) => (dirty ? setTarget(href) : navigateTo(href)),
    dialog: target === undefined ? null : (
      <ConfirmDialog
        title={t('analysis.leaveTitle')} body={t('analysis.leaveBody')} confirmLabel={t('analysis.leaveConfirm')} cancelLabel={t('common.cancel')}
        onConfirm={() => { setTarget(undefined); navigateTo(target) }} onCancel={cancel}
      />
    ),
  }
}
