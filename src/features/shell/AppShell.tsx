/**
 * The application shell: sidebar, topbar, breadcrumb, and the app-level
 * advisories that have to be visible from every screen.
 *
 * Composed from `Sidebar`, `Topbar` and `Breadcrumbs` — see their own header
 * comments for what each owns. This file's own job is the parts that don't
 * belong to any one of them: the desktop sidebar's collapse preference
 * (`useSidebarCollapsed`), the mobile drawer's open/close/focus lifecycle, and
 * the runtime data (`useAppRuntime`) that both `Sidebar` and the advisories
 * below need.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RouteId } from '../../app/routes'
import { useAppRuntime } from '../../app/runtime'
import type { SupportedLocale } from '../../i18n'
import { Banner } from '../../ui/Feedback'
import { useStackedTables } from '../../ui/useStackedTables'
import { Finder } from './Finder'
import { HelpPanel } from './HelpPanel'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { useIsMobileViewport } from './useIsMobileViewport'
import { useSidebarCollapsed } from './useSidebarCollapsed'

export function AppShell({
  route,
  locale,
  onSignOut,
  onSwitchOrganization,
  children,
}: {
  readonly route: RouteId
  readonly locale: SupportedLocale
  readonly onSignOut: () => Promise<void>
  /** Present only when the user may enter more than one company. */
  readonly onSwitchOrganization?: () => void
  readonly children: ReactNode
}) {
  const { t } = useTranslation()
  const { organization, organizationLocked, profile, role, choices, previousSelectionUnavailable } = useAppRuntime()
  const { collapsed, toggle } = useSidebarCollapsed()
  const isMobile = useIsMobileViewport()

  const [mobileOpen, setMobileOpen] = useState(false)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const wasMobileOpen = useRef(false)
  const contentRef = useRef<HTMLElement>(null)
  useStackedTables(contentRef, isMobile)

  const [finding, setFinding] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const openFinder = useCallback(() => setFinding(true), [])
  const closeFinder = useCallback(() => setFinding(false), [])
  const closeHelp = useCallback(() => {
    setHelpOpen(false)
    document.querySelector<HTMLElement>('.topbar__help')?.focus()
  }, [])
  // With the first paint, not after it: the hint in the menu must be true as soon as it can be read.
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k' && document.querySelector('[aria-modal="true"]') === null) {
        event.preventDefault()
        setFinding(true)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const openMobile = useCallback(() => setMobileOpen(true), [])
  const closeMobile = useCallback(() => setMobileOpen(false), [])

  // Moves focus into the drawer once it opens, so a keyboard/AT user who
  // triggered it isn't left with focus behind an off-canvas panel. On close,
  // restores it to the trigger — but only after this render commits, once
  // `shell__main`'s `inert` (F12.7-01) has actually been lifted; focusing it
  // any earlier is a silent no-op, since a browser refuses to focus anything
  // inside an inert subtree. The `wasMobileOpen` ref (rather than depending on
  // `mobileOpen` alone) is what keeps this from stealing focus on first mount,
  // when the drawer was never open to begin with.
  useEffect(() => {
    if (mobileOpen) {
      closeButtonRef.current?.focus()
    } else if (wasMobileOpen.current) {
      menuTriggerRef.current?.focus()
    }
    wasMobileOpen.current = mobileOpen
  }, [mobileOpen])

  useEffect(() => {
    if (!mobileOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMobile()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, closeMobile])

  // A route change — from a nav click, the back button, or a pasted URL —
  // always closes the mobile drawer, without every navigation path having to
  // remember to call closeMobile itself.
  useEffect(() => {
    setMobileOpen(false)
  }, [route])

  return (
    <div className="shell">
      {mobileOpen ? (
        <div className="shell__backdrop" aria-hidden="true" onClick={closeMobile} />
      ) : null}
      <Sidebar
        route={route}
        collapsed={collapsed}
        onToggleCollapse={toggle}
        onOpenFinder={openFinder}
        mobileOpen={mobileOpen}
        onCloseMobile={closeMobile}
        closeButtonRef={closeButtonRef}
        // F12.7-01: below the drawer breakpoint, a closed sidebar is
        // off-canvas in appearance only — `transform: translateX(-100%)`
        // leaves it fully present in the accessibility tree and tab order.
        // `inert` (native, no focus-trap library needed) removes it from
        // both while closed. Never applied on desktop, where the rail is
        // part of the permanent layout, not a drawer.
        inert={isMobile && !mobileOpen}
      />

      <div
        className="shell__main"
        // The other half of the same fix: while the mobile drawer is open,
        // the page behind it must not be reachable by Tab or AT — inert
        // gives both for free, which is also what contains keyboard focus
        // inside the drawer without a hand-rolled sentinel-based trap.
        inert={isMobile && mobileOpen}
      >
        <Topbar
          route={route}
          onOpenMobileNav={openMobile}
          menuTriggerRef={menuTriggerRef}
          mobileOpen={mobileOpen}
          organizationName={organization.name}
          userDisplayName={profile.displayName}
          role={role}
          locale={locale}
          onSignOut={onSignOut}
          onSwitchOrganization={onSwitchOrganization}
          canSwitchOrganization={onSwitchOrganization !== undefined && choices.length > 1}
          helpOpen={helpOpen}
          onToggleHelp={() => setHelpOpen((previous) => !previous)}
        />
        <main className="shell__content" ref={contentRef}>
          {previousSelectionUnavailable ? (
            <Banner tone="warning" label={t('common.warning')}>
              {t('shell.previousSelectionUnavailable', { organization: organization.name })}
            </Banner>
          ) : null}
          {organizationLocked ? <Banner tone="warning" label={t('common.warning')}>{t('cloudError.organizationLocked')}</Banner> : null}
          {children}
        </main>
      </div>
      {helpOpen ? <HelpPanel route={route} onClose={closeHelp} /> : null}
      {finding ? <Finder locale={locale} onClose={closeFinder} /> : null}
    </div>
  )
}
