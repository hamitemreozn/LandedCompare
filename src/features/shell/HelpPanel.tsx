/**
 * What the open screen is for and how to use it, beside the screen rather than
 * over it: it blocks nothing, and it follows along when the screen changes.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { RouteId } from '../../app/routes'
import { Icons } from '../../ui/icons'
import { labelKeyForRoute } from './navigation'

interface ScreenHelp {
  readonly what: string
  readonly steps: Readonly<Record<string, string>>
  readonly terms: Readonly<Record<string, { readonly term: string; readonly meaning: string }>>
}

export function HelpPanel({ route, onClose }: { readonly route: RouteId; readonly onClose: () => void }) {
  const { t } = useTranslation()
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.querySelector('[aria-modal="true"]') === null) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])
  const help = t(`guide.help.screens.${route}`, { returnObjects: true }) as unknown as ScreenHelp
  return (
    <aside className="help" id="help-panel" aria-labelledby="help-title">
      <div className="help__head">
        <h2 className="section-title" id="help-title">{t(labelKeyForRoute(route))}</h2>
        <button ref={closeRef} type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose}><Icons.close size={18} aria-hidden="true" /></button>
      </div>
      <div className="help__body">
        <p className="help__what">{help.what}</p>
        <section>
          <h3>{t('guide.help.steps')}</h3>
          <ol>{Object.entries(help.steps).map(([key, step]) => <li key={key}>{step}</li>)}</ol>
        </section>
        <section>
          <h3>{t('guide.help.terms')}</h3>
          <dl>{Object.entries(help.terms).map(([key, { term, meaning }]) => <div key={key}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl>
        </section>
      </div>
    </aside>
  )
}
