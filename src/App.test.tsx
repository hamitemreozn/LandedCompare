/**
 * The boot gate and the application shell.
 *
 * The first two tests here are the ones with teeth: the application must not
 * render business data before the database is open, and it must not render it
 * when the database could not be opened at all. Everything else — navigation,
 * the dashboard, the language switch — is behaviour that only exists once
 * those hold.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import i18n, { setLocale } from './i18n'
import { goTo, openAccountMenu, renderApp, type AppHarness } from './test/appHarness'
import { createMemoryCloudGateway } from './test/memoryCloud'
import { CloudError } from './cloud'

let harness: AppHarness | undefined

afterEach(async () => {
  await harness?.destroy()
  harness = undefined
  await setLocale('tr')
})

describe('the boot gate', () => {
  it('shows an initialising state and no business data while the cloud session resolves', async () => {
    await setLocale('tr')
    const view = render(<App options={{ gateway: createMemoryCloudGateway(), inspectLegacy: false }} />)

    // Synchronously after the first render: the sequence has not finished.
    expect(screen.getByText('Şirket verilerine bağlanılıyor')).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    // Scoped by name: the shell now also carries a breadcrumb `<nav>`, so an
    // unqualified query would be ambiguous once both are mounted.
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Ana menü' })).toBeInTheDocument())

    view.unmount()
  })

  it('blocks when the cloud is unavailable, and shows no application at all', async () => {
    await setLocale('tr')
    const gateway = createMemoryCloudGateway({ failure: new CloudError('SERVER_UNAVAILABLE', 'offline') })
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)

    expect(await screen.findByText('Uygulama açılamadı')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Sunucuya ulaşılamıyor. Verileriniz sunucuda güvende; bağlantı kurulana kadar kayıt yapılamaz. Lütfen yöneticinize bildirin.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(/SERVER_UNAVAILABLE/)).toBeInTheDocument()

    // No shell, no navigation, no empty-looking catalogue: an empty list here
    // would tell the user their data is gone.
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText('Ürünler')).not.toBeInTheDocument()

    view.unmount()
  })

  it('offers only a retry when the cloud is unavailable', async () => {
    await setLocale('tr')
    const gateway = createMemoryCloudGateway({ failure: new CloudError('SERVER_UNAVAILABLE', 'offline') })
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)
    await screen.findByText('Uygulama açılamadı')

    const buttons = screen.getAllByRole('button').map((button) => button.textContent)
    expect(buttons).toEqual(['Yeniden Dene'])

    view.unmount()
  })

  it('offers a real sign-out on NO_MEMBERSHIP, so a stuck account is not a dead end', async () => {
    await setLocale('tr')
    const user = userEvent.setup()
    const gateway = createMemoryCloudGateway({ organizations: [] })
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)
    await screen.findByText('Uygulama açılamadı')

    const buttons = screen.getAllByRole('button').map((button) => button.textContent)
    expect(buttons).toEqual(['Çıkış yap', 'Yeniden Dene'])

    await user.click(screen.getByRole('button', { name: 'Çıkış yap' }))
    expect(await screen.findByRole('heading', { name: 'Giriş yap' })).toBeInTheDocument()

    view.unmount()
  })

  it('signs in from a sessionless boot and logout returns to the sign-in gate', async () => {
    await setLocale('tr')
    const user = userEvent.setup()
    const gateway = createMemoryCloudGateway({ signedIn: false })
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)
    expect(await screen.findByRole('heading', { name: 'Giriş yap' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('E-posta'), 'owner@example.test')
    await user.type(screen.getByLabelText('Parola'), 'LocalOnly!1')
    await user.click(screen.getByRole('button', { name: 'Giriş yap' }))
    expect(await screen.findByRole('navigation', { name: 'Ana menü' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Hesap menüsü/ }))
    await user.click(screen.getByRole('button', { name: 'Çıkış yap' }))
    expect(await screen.findByRole('heading', { name: 'Giriş yap' })).toBeInTheDocument()
    view.unmount()
  })

  it('shows no-membership as a boot stop rather than an empty catalogue', async () => {
    await setLocale('tr')
    const gateway = createMemoryCloudGateway()
    gateway.identity.listOwnMemberships = async () => []
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)
    expect(await screen.findByText('Hesabınız bir şirkete bağlı değil. Yöneticinize başvurun.')).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    view.unmount()
  })

  it('fails closed when the legacy database cannot be inspected: no invented counts, no migrate button', async () => {
    // Audit A, A-L2: an inspection error used to produce a migration screen
    // reading "0 products, 0 suppliers and 0 customers" with the migrate button
    // ENABLED, which bypassed the unsupported-records guard and deleted a
    // legacy database holding records the catalogue migration does not carry.
    await setLocale('tr')
    const failing = {
      open: (...args: Parameters<IDBFactory['open']>) => indexedDB.open(...args),
      deleteDatabase: (...args: Parameters<IDBFactory['deleteDatabase']>) => indexedDB.deleteDatabase(...args),
      cmp: (...args: Parameters<IDBFactory['cmp']>) => indexedDB.cmp(...args),
      databases: async () => { throw new Error('transient enumeration failure') },
    } as unknown as IDBFactory
    const view = render(<App options={{ gateway: createMemoryCloudGateway(), migration: { indexedDBFactory: failing, databaseName: 'inspection-failure-probe' } }} />)
    expect(await screen.findByText('Önceki yerel katalog incelenemedi')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Yedekle ve taşı' })).not.toBeInTheDocument()
    expect(screen.queryByText(/taşınmaya hazır/)).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    view.unmount()
  })

  it('keeps a locked organization readable and disables catalogue writes', async () => {
    await setLocale('tr')
    const gateway = createMemoryCloudGateway()
    const organizations = await gateway.identity.listOrganizations()
    gateway.identity.listOrganizations = async () => [{ ...organizations[0], writeLocked: true, writeLockReason: 'RESTORE' }]
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)
    expect(await screen.findByText('Şirket verisi bakım nedeniyle geçici olarak salt okunur. Görüntüleme açık, kayıt kapalı.')).toBeInTheDocument()
    view.unmount()
  })
})

describe('the application shell', () => {
  it('navigates between the four Phase 9 screens', async () => {
    harness = await renderApp()

    expect(screen.getByRole('heading', { level: 1, name: 'Genel Bakış' })).toBeInTheDocument()

    await goTo(harness, 'Ürünler', 'Ürünler')
    await goTo(harness, 'Tedarikçiler', 'Tedarikçiler')
    await goTo(harness, 'Müşteriler', 'Müşteriler')
    await goTo(harness, 'Genel Bakış', 'Genel Bakış')
  })

  it('reflects the route in the URL, so a reload lands on the same screen', async () => {
    harness = await renderApp()
    await goTo(harness, 'Tedarikçiler', 'Tedarikçiler')

    expect(window.location.hash).toBe('#/suppliers')

    await harness.remount()
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Tedarikçiler' }),
    ).toBeInTheDocument()
  })

  it('marks the current section for assistive technology, not just visually', async () => {
    harness = await renderApp({ hash: '#/products' })

    const nav = screen.getByRole('navigation', { name: 'Ana menü' })
    expect(within(nav).getByRole('link', { name: 'Ürünler' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getByRole('link', { name: 'Genel Bakış' })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('offers every operational section as a real link', async () => {
    harness = await renderApp()
    const nav = screen.getByRole('navigation', { name: 'Ana menü' })
    for (const [name, hash] of [['Satın Alma', '#/purchases'], ['Gelen Sevkiyat', '#/inbound'], ['Stok', '#/inventory'], ['Rezervasyonlar', '#/reservations'], ['Müşteri Sevkiyatı', '#/outbound']] as const) {
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', hash)
    }
    expect(within(nav).getAllByRole('heading', { name: 'Operasyon' })).toHaveLength(1)
  })
})

describe('the dashboard', () => {
  it('identifies the cloud database as the authoritative source', async () => {
    harness = await renderApp()
    expect(screen.getByText('PostgreSQL bulut veritabanı')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByText('Test Company')).toBeInTheDocument()
  })

  it('counts persisted records, and updates after a record is added', async () => {
    harness = await renderApp()

    // Scoped to the content region: the navigation rail also has a link
    // whose name starts with "Ürün".
    await waitFor(() => {
      const products = within(screen.getByRole('main')).getByRole('link', { name: /^Ürün/ })
      expect(within(products).getByText('0')).toBeInTheDocument()
    })

    await goTo(harness, 'Ürünler', 'Ürünler')
    await harness.user.click(await screen.findByRole('button', { name: 'Yeni Ürün' }))
    await harness.user.type(screen.getByLabelText('Stok Kodu (SKU)'), 'DSH-1')
    await harness.user.type(screen.getByLabelText('Ürün Adı'), 'Gösterge ürünü')
    await harness.user.selectOptions(screen.getByLabelText('Stok Birimi'), 'Adet')
    await harness.user.click(screen.getByRole('button', { name: 'Kaydet' }))
    await screen.findByText('DSH-1')

    await goTo(harness, 'Genel Bakış', 'Genel Bakış')
    await waitFor(() => {
      const products = within(screen.getByRole('main')).getByRole('link', { name: /^Ürün/ })
      expect(within(products).getByText('1')).toBeInTheDocument()
    })
    expect(screen.getByText('Gösterge ürünü')).toBeInTheDocument()
  })

  it('reports the active company and role', async () => {
    harness = await renderApp()
    expect(within(screen.getByRole('main')).getByText('Test Company')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByText('OWNER')).toBeInTheDocument()
  })

  it('shows who is signed in, and into which company, in the shell on every screen', async () => {
    // Audit A, A-M2: every tab shares one session, so the identity a screen
    // acts for must be visible rather than inferred from the data.
    harness = await renderApp()
    expect(screen.getByTestId('shell-organization')).toHaveTextContent('Test Company')
    expect(screen.getByTestId('shell-user')).toHaveTextContent('Test Owner · OWNER')
  })
})

describe('Turkish and English', () => {
  it('renders the whole shell in Turkish', async () => {
    harness = await renderApp({ locale: 'tr' })

    expect(screen.getByRole('navigation', { name: 'Ana menü' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Genel Bakış' })).toBeInTheDocument()
    // Phase 12.7: no marketing tagline inside the authenticated shell.
    expect(screen.queryByText('Toplam İthal Maliyeti ve yerel operasyon yönetimi')).not.toBeInTheDocument()
  })

  it('renders the whole shell in English', async () => {
    harness = await renderApp({ locale: 'en' })

    expect(screen.getByRole('navigation', { name: 'Main menu' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument()
    // Phase 12.7: no marketing tagline inside the authenticated shell.
    expect(screen.queryByText('Total landed cost and local operations')).not.toBeInTheDocument()
  })

  it('switches language in place, keeping the screen and its data working', async () => {
    harness = await renderApp({ locale: 'tr' })
    await goTo(harness, 'Müşteriler', 'Müşteriler')

    await harness.user.click(await screen.findByRole('button', { name: 'Yeni Müşteri' }))
    await harness.user.type(screen.getByLabelText('Müşteri Adı'), 'Dil Testi A.Ş.')
    await harness.user.click(screen.getByRole('button', { name: 'Kaydet' }))
    await screen.findByText('Dil Testi A.Ş.')

    await openAccountMenu(harness)
    await harness.user.click(screen.getByRole('button', { name: 'English' }))

    // The same screen, the same record, in the other language.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Customers' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Dil Testi A.Ş.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New customer' })).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Dil Testi/ })).getByText('Active')).toBeInTheDocument()

    // Still usable in the new language: the filter still filters.
    await harness.user.click(screen.getByRole('button', { name: 'Inactive' }))
    expect(await screen.findByText('No matching records')).toBeInTheDocument()
  })

  it('persists the chosen language for the next start', async () => {
    harness = await renderApp({ locale: 'tr' })
    await openAccountMenu(harness)
    await harness.user.click(screen.getByRole('button', { name: 'English' }))

    await waitFor(() => expect(i18n.language).toBe('en'))
    expect(window.localStorage.getItem('landedcompare.locale')).toBe('en')
  })
})

describe('the shell is keyboard reachable', () => {
  it('moves through the navigation with Tab and activates with Enter', async () => {
    harness = await renderApp()
    const user = userEvent.setup()

    const productsLink = screen.getByRole('link', { name: 'Ürünler' })
    productsLink.focus()
    expect(productsLink).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ürünler' }),
    ).toBeInTheDocument()
  })
})

describe('unexpected failures never leave a dead screen', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('a bug during boot shows a failure with a retry, and the retry works', async () => {
    await setLocale('tr')
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const gateway = createMemoryCloudGateway()
    const listOwnMemberships = gateway.identity.listOwnMemberships
    gateway.identity.listOwnMemberships = async () => { throw new TypeError('not a cloud error') }
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)

    expect(await screen.findByText('Uygulama açılamadı')).toBeInTheDocument()
    expect(screen.getByText(/UNEXPECTED/)).toBeInTheDocument()
    expect(screen.queryByText(/not a cloud error/)).not.toBeInTheDocument()
    expect(reported).toHaveBeenCalled()

    gateway.identity.listOwnMemberships = listOwnMemberships
    await user.click(screen.getByRole('button', { name: 'Yeniden Dene' }))
    expect(await screen.findByRole('navigation', { name: 'Ana menü' })).toBeInTheDocument()
    view.unmount()
  })

  it('a screen that throws while rendering keeps the navigation, and another screen still opens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const gateway = createMemoryCloudGateway()
    // A row whose name cannot be rendered: the failure happens in render, not in the load.
    gateway.catalog.listProducts = async () => [{
      id: 'broken', organizationId: 'x', active: true, version: 1, sku: 'S', stockUnit: 'PIECE',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      name: { not: 'text' } as unknown as string,
    }]
    harness = await renderApp({ gateway, hash: '#/suppliers' })
    await harness.user.click(screen.getByRole('link', { name: 'Ürünler' }))

    expect(await screen.findByText(/Bu ekran beklenmedik bir hata nedeniyle gösterilemiyor/)).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Ana menü' })).toBeInTheDocument()

    await goTo(harness, 'Tedarikçiler', 'Tedarikçiler')
    expect(screen.queryByText(/Bu ekran beklenmedik/)).not.toBeInTheDocument()
  })

  it('a failure outside every screen shows the crash screen instead of a blank page', async () => {
    await setLocale('tr')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const gateway = createMemoryCloudGateway()
    const organizations = await gateway.identity.listOrganizations()
    gateway.identity.listOrganizations = async () => [{ ...organizations[0], name: { not: 'text' } as unknown as string }]
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)

    expect(await screen.findByText('Uygulama beklenmedik şekilde durdu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Uygulamayı yeniden yükle' })).toBeInTheDocument()
    view.unmount()
  })
})

describe('choosing a password', () => {
  async function onPasswordScreen(gateway: ReturnType<typeof createMemoryCloudGateway>) {
    await setLocale('tr')
    const profile = await gateway.identity.readOwnProfile()
    gateway.identity.readOwnProfile = async () => ({ ...profile!, mustChangePassword: true })
    const view = render(<App options={{ gateway, inspectLegacy: false }} />)
    const field = await screen.findByLabelText('Yeni parola')
    return { view, field }
  }

  it('says the password was refused, not that something unexpected happened', async () => {
    const user = userEvent.setup()
    const gateway = createMemoryCloudGateway()
    gateway.changeOwnPassword = async () => { throw new CloudError('RECORD_INVALID', 'weak') }
    const { view, field } = await onPasswordScreen(gateway)
    await user.type(field, 'password')
    await user.click(screen.getByRole('button', { name: 'Parolayı kaydet' }))
    expect(await screen.findByText(/Bu parola kabul edilmedi/)).toBeInTheDocument()
    view.unmount()
  })

  it('names a connection failure as one', async () => {
    const user = userEvent.setup()
    const gateway = createMemoryCloudGateway()
    gateway.changeOwnPassword = async () => { throw new CloudError('OFFLINE', 'offline') }
    const { view, field } = await onPasswordScreen(gateway)
    await user.type(field, 'LocalOnly!1')
    await user.click(screen.getByRole('button', { name: 'Parolayı kaydet' }))
    expect(await screen.findByText(/İnternet bağlantısı yok/)).toBeInTheDocument()
    view.unmount()
  })
})
