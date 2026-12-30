/**
 * Find anything, or start anything, by typing a few letters of it.
 *
 * A combobox over one list, inside a dialog: the focus stays in the field and
 * the arrow keys move the highlighted row, so it works without a mouse and
 * without looking.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppRuntime } from '../../app/runtime'
import { followLink } from '../../app/useRoute'
import type { SupportedLocale } from '../../i18n'
import { Icons } from '../../ui/icons'
import { matchesSearch } from '../shared/masterData'
import { CREATE_ENTRIES, loadRecordEntries, type FinderEntry, type FinderGroup } from './finderEntries'
import { NAV_GROUPS } from './navigation'

const PAGE_ENTRIES: readonly FinderEntry[] = NAV_GROUPS.flatMap((group) => group.items).map((item) => ({ key: `page-${item.id}`, group: 'pages', icon: item.icon, labelKey: item.labelKey, href: item.href, search: [] }))
const GROUPS: readonly FinderGroup[] = ['records', 'create', 'pages']
const RECORD_LIMIT = 12

export function Finder({ locale, onClose }: { readonly locale: SupportedLocale; readonly onClose: () => void }) {
  const { t } = useTranslation()
  const { gateway, organization } = useAppRuntime()
  const id = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [records, setRecords] = useState<{ readonly entries: readonly FinderEntry[]; readonly incomplete: boolean }>({ entries: [], incomplete: false })
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    let open = true
    void loadRecordEntries(gateway, organization.id).then((loaded) => { if (open) setRecords(loaded) })
    return () => { open = false }
  }, [gateway, organization.id])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    inputRef.current?.focus()
    return () => before?.focus?.()
  }, [])

  const found = useMemo(() => {
    const words = query.trim().split(/\s+/).filter((word) => word !== '')
    const labelOf = (entry: FinderEntry) => entry.label ?? t(entry.labelKey!)
    const matches = (entry: FinderEntry) => words.every((word) => matchesSearch([labelOf(entry), entry.kindKey === undefined ? undefined : t(entry.kindKey), ...entry.search], word, locale))
    return [
      // Before anything is typed there is nothing to rank records by, so the commands come first.
      ...(words.length === 0 ? [] : records.entries.filter(matches).slice(0, RECORD_LIMIT)),
      ...CREATE_ENTRIES.filter(matches), ...PAGE_ENTRIES.filter(matches),
    ]
  }, [query, records, t, locale])
  const current = Math.min(active, found.length - 1)

  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [current, found])

  const go = (entry: FinderEntry | undefined) => {
    if (entry === undefined) return
    onClose()
    followLink(entry.href)
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(found.length, 1))
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      go(found[current])
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    } else if (event.key === 'Tab') {
      // The field is the only stop inside the dialog.
      event.preventDefault()
    }
  }

  return (
    <div className="finder-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="finder" role="dialog" aria-modal="true" aria-label={t('guide.finder.title')}>
        <div className="finder__field">
          <Icons.search size={18} aria-hidden="true" />
          <input
            ref={inputRef} type="text" role="combobox" autoComplete="off" spellCheck={false}
            aria-label={t('guide.finder.title')} aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={found.length === 0 ? undefined : `${id}-${current}`}
            placeholder={t('guide.finder.placeholder')} value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0) }} onKeyDown={onKeyDown}
          />
          <span className="kbd" aria-hidden="true">Esc</span>
        </div>
        <ul className="finder__list" id={`${id}-list`} role="listbox" aria-label={t('guide.finder.title')} ref={listRef}>
          {GROUPS.flatMap((group) => {
            const entries = found.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.group === group)
            return entries.length === 0 ? [] : [
              <li className="finder__group" role="presentation" key={group}>{t(`guide.finder.${group}`)}</li>,
              ...entries.map(({ entry, index }) => {
                const Icon = entry.icon
                return (
                  <li
                    key={entry.key} id={`${id}-${index}`} className="finder__item" role="option" aria-selected={index === current}
                    onMouseMove={() => setActive(index)} onClick={() => go(entry)}
                  >
                    <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                    <span className="finder__label">{entry.label ?? t(entry.labelKey!)}</span>
                    {entry.kindKey === undefined ? null : <span className="finder__meta">{entry.detail === undefined ? '' : `${entry.detail} · `}{t(entry.kindKey)}</span>}
                  </li>
                )
              }),
            ]
          })}
        </ul>
        {found.length === 0 ? <p className="finder__empty">{t('guide.finder.none', { query })}</p> : null}
        {records.incomplete ? <p className="finder__empty">{t('guide.finder.failed')}</p> : null}
        <p className="visually-hidden" role="status">{t('guide.finder.count', { count: found.length })}</p>
      </div>
    </div>
  )
}
